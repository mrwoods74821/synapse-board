"""Check cyclomatic complexity in committed Git trees."""

import argparse
import collections
import contextlib
import fnmatch
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys


DEFAULT_POLICY = Path('.quality/lizard/policy.json')


def git(*args):
    """Read Git output without path quoting or encoding changes."""
    return subprocess.run(['git', '--no-replace-objects', *args], check=True,
                          capture_output=True).stdout


def resolve_commit(ref):
    """Resolve a commit or report the unavailable input."""
    return git('rev-parse', '--verify', '--end-of-options',
               f'{ref}^{{commit}}').decode('ascii').strip()


def tree(commit):
    """Index regular files by path and object ID."""
    entries = {}
    for item in git('ls-tree', '-rz', commit).split(b'\0')[:-1]:
        meta, path = item.split(b'\t', 1)
        mode, _, oid = meta.split()
        if mode in {b'100644', b'100755'}:
            entries[os.fsdecode(path)] = oid.decode('ascii')
        else:
            print(f'SKIPPED non-regular Git entry: {os.fsdecode(path)!r}')
    return entries


def rename_sources(base, head):
    """Map renamed paths to their base paths."""
    fields = iter(git('diff', '--name-status', '-z', '--find-renames',
                      '--diff-filter=R', base, head, '--').split(b'\0')[:-1])
    return {os.fsdecode(new): os.fsdecode(old)
            for _, old, new in zip(fields, fields, fields, strict=True)}


def read_policy(path, head):
    """Use the outgoing policy unless the caller supplies a report policy."""
    data = path.read_bytes() if path else git('show', f'{head}:{DEFAULT_POLICY}')
    policy = json.loads(data)
    if not isinstance(policy, dict) or policy.get('mode') not in {'all', 'changed'}:
        raise ValueError('Set policy mode to all or changed.')
    limit = policy.get('max_ccn')
    if type(limit) is not int or limit < 1:
        raise ValueError('Set max_ccn to a positive integer.')
    exclusions = policy.get('exclude', [])
    if not isinstance(exclusions, list) or not all(
            isinstance(pattern, str) and pattern for pattern in exclusions):
        raise ValueError('Set exclude to a list of nonempty path patterns.')
    return policy


def functions(analyzer, path, oid):
    """Read one Git blob and return its function metrics."""
    data = git('cat-file', 'blob', oid)
    try:
        source = data.decode('utf-8-sig')
    except UnicodeDecodeError as error:
        raise ValueError(f'Cannot read supported source {path!r} as UTF-8.') from error
    diagnostics = io.StringIO()
    with contextlib.redirect_stderr(diagnostics):
        engine = analyzer.analyze_file
        if 'GENERATED CODE' in source or 'lizard forgive' in source:
            # Inspect real comments before Lizard can truncate the token stream.
            def reject_generated(tokens, reader):
                for token in tokens:
                    comment = reader.get_comment_from_token(token)
                    if comment and 'GENERATED CODE' in comment:
                        raise ValueError(f'Generated marker in {path!r}. '
                                         'Review the policy exclusion.')
                    if comment and comment.strip().lstrip('#').lstrip().startswith(
                            'lizard forgive'):
                        raise ValueError(f'Inline Lizard suppression in {path!r}. '
                                         'Use an approved policy exclusion.')
                    yield token

            processors = engine.processors
            engine = analyzer.FileAnalyzer([reject_generated, *processors])
        result = engine.analyze_source_code(path, source)
    if diagnostics.getvalue():
        raise ValueError(f'Incomplete analysis of {path!r}: '
                         f'{diagnostics.getvalue().strip()}')
    return result.function_list


def overload_signature(path, item):
    """Ignore Java parameter names when Lizard emits distinguishable types."""
    if not path.lower().endswith('.java'):
        return item.long_name
    parameters = []
    for parameter in item.full_parameters:
        parameter = re.sub(r'^\s*final\s+', '', parameter.strip())
        match = re.fullmatch(r'(.+?)\s+[\w$]+\s*((?:\[\s*\]\s*)*)', parameter)
        if not match:
            return item.long_name
        parameters.append(''.join((match[1] + match[2]).split()))
    return tuple(parameters)


def comparison_keys(path, previous, current):
    """Index baseline scores and find ambiguous function identities."""
    old_names = collections.Counter(item.name for item in previous)
    new_names = collections.Counter(item.name for item in current)

    def identity(item):
        if old_names[item.name] > 1 or new_names[item.name] > 1:
            return item.name, overload_signature(path, item)
        return item.name, ''

    old = collections.defaultdict(list)
    for item in previous:
        old[identity(item)].append(item.cyclomatic_complexity)
    return old, collections.Counter(map(identity, current)), identity


def compare_file(analyzer, path, oid, previous_path, previous_oid, limit):
    """Yield findings for the head blob and its optional predecessor."""
    current = functions(analyzer, path, oid)
    if all(item.cyclomatic_complexity <= limit for item in current):
        return
    previous = (functions(analyzer, previous_path, previous_oid)
                if previous_oid else [])
    old, counts, identity = comparison_keys(path, previous, current)
    for item in current:
        score = item.cyclomatic_complexity
        if score <= limit:
            continue
        key = identity(item)
        candidates = old[key]
        if (len(candidates) > 1 or counts[key] > 1) and previous_oid:
            yield item, True, 'ambiguous function identity'
        elif candidates and score <= candidates[0]:
            yield item, False, f'base score {candidates[0]}'
        else:
            reason = f'base score {candidates[0]}' if candidates else 'new finding'
            yield item, True, reason


def comparison_base(policy, head, ref):
    """Use the remote commit or the integration merge base for a new branch."""
    if policy['mode'] == 'all':
        return None
    if ref and set(ref) != {'0'}:
        return resolve_commit(ref)
    integration = policy.get('integration_ref')
    if not isinstance(integration, str) or not integration:
        raise ValueError('Set integration_ref or supply --base in changed mode.')
    target = resolve_commit(integration)
    return git('merge-base', head, target).decode('ascii').strip()


def classify_paths(analyzer, entries, exclusions):
    """Separate supported files, policy exclusions, and unscanned types."""
    supported = []
    unsupported = collections.Counter()
    excluded = 0
    for path, oid in entries.items():
        if any(fnmatch.fnmatchcase(path, pattern) for pattern in exclusions):
            excluded += 1
            continue
        reader = analyzer.get_reader_for(path)
        if reader:
            supported.append((path, oid, reader))
        else:
            unsupported[Path(path).suffix or '(no extension)'] += 1
    return supported, unsupported, excluded


def report_coverage(supported, scanned, excluded, unsupported):
    """Report file coverage separately from function findings."""
    print(f'Lizard: {supported} supported files, {scanned} analyzed, '
          f'{excluded} excluded from the outgoing tree.')
    if unsupported:
        print('Unscanned file types (includes non-code): ' + ', '.join(
            f'{extension!r} ({count})' for extension, count in
            sorted(unsupported.items())))


def check(analyzer, head, base, policy, report_only):
    """Report coverage and apply the selected complexity policy."""
    previous = tree(base) if base else {}
    renamed = rename_sources(base, head) if base else {}
    supported, unsupported, excluded = classify_paths(analyzer, tree(head),
                                                       policy.get('exclude', []))
    scanned = blocked = 0
    for path, oid, reader in supported:
        old_path = renamed.get(path, path)
        old_oid = previous.get(old_path)
        if old_oid and analyzer.get_reader_for(old_path) is not reader:
            old_oid = None
        if base and old_oid == oid:
            continue
        scanned += 1
        for item, fails, reason in compare_file(analyzer, path, oid, old_path,
                                                old_oid, policy['max_ccn']):
            blocked += fails
            level = 'ERROR' if fails and not report_only else 'WARNING'
            print(f'{level}: {path!r}:{item.start_line}-{item.end_line}: '
                  f'{item.name} CCN {item.cyclomatic_complexity} > '
                  f'{policy["max_ccn"]} ({reason})')
    report_coverage(len(supported), scanned, excluded, unsupported)
    return int(bool(blocked) and not report_only)


def main():
    """Return 0 for success, 1 for blocking findings, or 2 for check errors."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--head', required=True)
    parser.add_argument('--base')
    parser.add_argument('--policy', type=Path)
    parser.add_argument('--report-only', action='store_true')
    args = parser.parse_args()
    try:
        import lizard  # Load only when the checker runs.

        head = resolve_commit(args.head)
        policy = read_policy(args.policy, head)
        base = comparison_base(policy, head, args.base)
        return check(lizard, head, base, policy, args.report_only)
    except subprocess.CalledProcessError as error:
        detail = error.stderr.decode(errors='replace').strip()
        print(f'Lizard: cannot read the requested Git inputs. {detail}',
              file=sys.stderr)
    except (ImportError, OSError, ValueError, TypeError) as error:
        print(f'Lizard: cannot complete the check. {error}', file=sys.stderr)
    return 2


if __name__ == '__main__':
    sys.exit(main())

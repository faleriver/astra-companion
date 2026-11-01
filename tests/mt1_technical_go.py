"""Hash-bound manual review gate reusing Q9's offline synthetic Go sandbox."""
import argparse
import json
from pathlib import Path
from q9_technical import sha, timestamp
from q9_technical_go import CHECKS, read_record, go_blocks, execute
from mt1_technical import DEFAULT_OUTPUT, plan


def alias(case):
    if case not in {c['case_id'] for c in plan() if c['language'] == 'go'}:
        raise ValueError('MT1_GO_CASE_REQUIRED')
    return 'go-original-1' if '-original-' in case else 'go-variant-1'


def prepare(case, directory):
    alias(case)
    record = read_record(DEFAULT_OUTPUT, case)
    blocks = go_blocks(record['reply'])
    if len(blocks) != 1: raise ValueError('ONE_CODE_BLOCK_REQUIRED')
    directory.mkdir(parents=True, exist_ok=False, mode=0o700)
    (directory / 'candidate.go.txt').write_text(blocks[0])
    review = {'case_id': case, 'reply_sha256': sha(record['reply']), 'code_sha256': sha(blocks[0]),
        'reviewer': '', 'notes': '', 'safe_to_execute': False, 'checks': {c: False for c in CHECKS},
        'function_name': 'remove' if '-original-' in case else 'dropAll'}
    (directory / 'review.json').write_text(json.dumps(review, ensure_ascii=False, indent=2) + '\n')


def run(path):
    review = json.loads(path.read_text()); case = review['case_id']; shape = alias(case)
    record = read_record(DEFAULT_OUTPUT, case); blocks = go_blocks(record['reply'])
    code = (path.parent / 'candidate.go.txt').read_text()
    if not review.get('safe_to_execute') or not review.get('reviewer') or not review.get('notes'):
        raise ValueError('MANUAL_REVIEW_REQUIRED')
    if set(review['checks']) != set(CHECKS) or any(review['checks'][c] is not True for c in CHECKS):
        raise ValueError('ALL_MANUAL_CHECKS_REQUIRED')
    if len(blocks) != 1 or code != blocks[0] or sha(code) != review['code_sha256'] or sha(record['reply']) != review['reply_sha256']:
        raise ValueError('EXACT_SOURCE_REVIEW_MISMATCH')
    expected = 'remove' if '-original-' in case else 'dropAll'
    if review['function_name'] != expected: raise ValueError('FUNCTION_NAME_CHANGED')
    result = {**execute(code, shape, expected), 'case_id': case, 'timestamp': timestamp(),
        'reply_sha256': sha(record['reply']), 'review_sha256': sha(path.read_bytes()),
        'scope': 'exact manually reviewed first-answer function; Q9 offline sandbox; no semantic code edits'}
    with (path.parent / 'result.json').open('x') as out: json.dump(result, out, ensure_ascii=False, indent=2)
    print(json.dumps({k: result[k] for k in ('case_id', 'passed', 'exit_code', 'boundaries')}))


def main():
    p = argparse.ArgumentParser(description=__doc__); p.add_argument('command', choices=('prepare', 'run'))
    p.add_argument('--case'); p.add_argument('--directory', type=Path); p.add_argument('--review', type=Path)
    a = p.parse_args()
    if a.command == 'prepare': prepare(a.case, a.directory)
    else: run(a.review)


if __name__ == '__main__': main()

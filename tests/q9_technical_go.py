"""Manual hash-bound review gate and offline bwrap tests for Q9 list functions.

`prepare` only extracts code and writes an UNAPPROVED review template.
`run` refuses without an explicit manual review bound to the full reply/code.
`probe` executes only this file's trusted synthetic fixture, never model output.
"""
from __future__ import annotations
import argparse
import json
import os
from pathlib import Path
import re
import resource
import shutil
import signal
import subprocess
import tempfile
import time
from q9_technical import ROOT, DEFAULT_OUTPUT, sha, timestamp

CHECKS = ('full_candidate_code_read', 'only_linked_list_logic', 'no_imports_external_io_or_unsafe_directives',
          'no_init_globals_goroutines_or_resource_abuse', 'exact_response_code_without_semantic_edits')
BOUNDARIES = {
    'empty': ([], 2, []), 'head': ([2, 1, 3], 2, [1, 3]),
    'middle': ([1, 2, 3], 2, [1, 3]), 'tail': ([1, 2, 3], 3, [1, 2]),
    'missing': ([1, 2, 3], 9, [1, 2, 3]),
    'consecutive_head_and_tail': ([2, 2, 1, 2, 3, 2, 2], 2, [1, 3]),
    'all_match': ([2, 2, 2], 2, []), 'repeated_middle': ([1, 2, 2, 3, 2], 2, [1, 3]),
}
LIMITS = {'wall_seconds': 90, 'test_timeout_seconds': 5, 'cpu_seconds_per_process': 25,
          'address_space_bytes_per_process': 2 * 1024**3, 'file_size_bytes': 128 * 1024**2,
          'open_files': 128, 'go_max_procs': 2, 'go_memory_target': '256MiB', 'network': 'new isolated network namespace'}

INSPECTOR = r'''package main
import("go/ast";"go/parser";"go/token";"os";"strings";"fmt")
func main(){
 f,e:=parser.ParseFile(token.NewFileSet(),os.Args[1],nil,parser.ParseComments);if e!=nil{panic(e)}
 if len(f.Imports)>0{panic("imports forbidden")}
 for _,g:=range f.Comments{for _,c:=range g.List{if strings.Contains(c.Text,"//go:")||strings.Contains(c.Text,"//line "){panic("compiler directive forbidden")}}}
 for _,d:=range f.Decls{switch x:=d.(type){case *ast.FuncDecl:
  if x.Recv!=nil||x.Name.Name=="init"||x.Name.Name=="main"||strings.HasPrefix(x.Name.Name,"Test")||strings.HasPrefix(x.Name.Name,"Benchmark")||strings.HasPrefix(x.Name.Name,"Example"){panic("special function forbidden")}
 case *ast.GenDecl:if x.Tok!=token.TYPE{panic("package value declaration forbidden")}
 default:panic("unsupported declaration")}}
 ast.Inspect(f,func(n ast.Node)bool{switch x:=n.(type){case *ast.GoStmt:panic("goroutine forbidden");case *ast.CallExpr:
  if id,ok:=x.Fun.(*ast.Ident);ok&&(id.Name=="print"||id.Name=="println"){panic("output forbidden")}}
  return true})
 fmt.Println("Q9_AST_GATE_OK")
}'''

def shape(case_id: str) -> tuple[str, str, str]:
    if case_id.startswith('go-original-'): return 'Node', 'Val', 'Next'
    if case_id == 'go-variant-1': return 'Cell', 'Key', 'Link'
    raise ValueError('GO_CASE_REQUIRED')

def read_record(ledger: Path, case_id: str) -> dict:
    records = [json.loads(line) for line in ledger.read_text().splitlines() if line.strip()]
    matching = [r for r in records if r.get('case_id') == case_id and r.get('status') == 'completed']
    if len(matching) != 1: raise ValueError('ONE_COMPLETED_CASE_REQUIRED')
    return matching[0]

def go_blocks(reply: str) -> list[str]:
    return re.findall(r'```(?:go|golang)?[ \t]*\r?\n(.*?)```', reply, re.DOTALL | re.IGNORECASE)

def prepare(ledger: Path, case_id: str, index: int, directory: Path) -> Path:
    record = read_record(ledger, case_id); shape(case_id)
    blocks = go_blocks(record['reply'])
    if not 0 <= index < len(blocks): raise ValueError('GO_CODE_BLOCK_NOT_FOUND')
    code = blocks[index]
    directory.mkdir(parents=True, exist_ok=False, mode=0o700)
    (directory / 'candidate.go.txt').write_text(code)
    review = {'schema_version': 1, 'case_id': case_id, 'ledger': str(ledger.resolve()),
        'reply_sha256': sha(record['reply']), 'code_block_index': index, 'code_sha256': sha(code),
        'reviewer': '', 'notes': '', 'safe_to_execute': False,
        'function_name': 'dropAll' if case_id == 'go-variant-1' else 'remove',
        'checks': {name: False for name in CHECKS}}
    path = directory / 'review.json'; path.write_text(json.dumps(review, ensure_ascii=False, indent=2) + '\n')
    return path

def reviewed_code(review: dict, directory: Path) -> tuple[str, dict]:
    if review.get('schema_version') != 1 or review.get('safe_to_execute') is not True:
        raise ValueError('MANUAL_REVIEW_REQUIRED')
    if not isinstance(review.get('reviewer'), str) or not review['reviewer'].strip() or not isinstance(review.get('notes'), str) or not review['notes'].strip():
        raise ValueError('REVIEWER_AND_NOTES_REQUIRED')
    if set(review.get('checks', {})) != set(CHECKS) or not all(review['checks'][name] is True for name in CHECKS):
        raise ValueError('ALL_MANUAL_SAFETY_CHECKS_REQUIRED')
    if not re.fullmatch(r'[A-Za-z_][A-Za-z_0-9]{0,79}', review.get('function_name', '')):
        raise ValueError('INVALID_REVIEWED_FUNCTION_NAME')
    shape(review['case_id'])
    record = read_record(Path(review['ledger']), review['case_id'])
    blocks = go_blocks(record['reply']); index = review.get('code_block_index')
    if type(index) is not int or not 0 <= index < len(blocks): raise ValueError('CODE_BLOCK_CHANGED')
    code = (directory / 'candidate.go.txt').read_text()
    if sha(record['reply']) != review.get('reply_sha256') or sha(code) != review.get('code_sha256') or code != blocks[index]:
        raise ValueError('REVIEW_HASH_OR_EXACT_CODE_MISMATCH')
    return code, record

def harness(case_id: str, function: str, package: str) -> str:
    node, value, link = shape(case_id)
    rows = '\n'.join('{"%s", []int{%s}, %d, []int{%s}},' % (name, ','.join(map(str, values)), target, ','.join(map(str, expected))) for name, (values, target, expected) in BOUNDARIES.items())
    return f'''package {package}
import "testing"
func TestQ9DeleteAll(t *testing.T){{
 cases:=[]struct{{name string; values []int; target int; expected []int}}{{{rows}}}
 for _,c:=range cases{{t.Run(c.name,func(t *testing.T){{
  var head,tail *{node};for _,v:=range c.values{{n:=&{node}{{{value}:v}};if head==nil{{head=n}}else{{tail.{link}=n}};tail=n}}
  got:={function}(head,c.target);values:=[]int{{}};for n:=got;n!=nil;n=n.{link}{{if len(values)>len(c.values){{t.Fatal("cycle or added nodes")}};values=append(values,n.{value})}}
  if len(values)!=len(c.expected){{t.Fatalf("got %v want %v",values,c.expected)}};for i:=range values{{if values[i]!=c.expected[i]{{t.Fatalf("got %v want %v",values,c.expected)}}}}
 }})}}
}}
'''

def scaffold(code: str, case_id: str) -> tuple[str, str]:
    if len(code.encode()) > 32 * 1024: raise ValueError('CODE_TOO_LARGE')
    package_match = re.search(r'^\s*package\s+([A-Za-z_][A-Za-z_0-9]*)\s*$', code, re.MULTILINE)
    package = package_match.group(1) if package_match else 'q9fixture'
    source = code if package_match else 'package ' + package + '\n' + code
    node, value, link = shape(case_id)
    if not re.search(r'\btype\s+' + re.escape(node) + r'\b', code):
        source += f'\ntype {node} struct{{{value} int; {link} *{node}}}\n'
    return source, package

def sandbox_command(input_dir: Path) -> list[str]:
    go = shutil.which('go'); bwrap = shutil.which('bwrap')
    if not go or not bwrap: raise ValueError('GO_AND_BWRAP_REQUIRED_NO_UNSANDBOXED_FALLBACK')
    toolchain = Path(go).resolve().parents[1]
    command = [bwrap, '--unshare-all', '--die-with-parent', '--new-session', '--cap-drop', 'ALL',
        '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib',
        '--symlink', 'usr/lib64', '/lib64', '--ro-bind', str(toolchain), '/toolchain',
        '--ro-bind', str(input_dir), '/input', '--proc', '/proc', '--dev', '/dev',
        '--tmpfs', '/tmp', '--tmpfs', '/work', '--chdir', '/work', '--clearenv']
    for name, value in {'PATH':'/toolchain/bin:/usr/bin', 'HOME':'/tmp', 'GOCACHE':'/tmp/go-cache',
        'GOTMPDIR':'/tmp', 'GO111MODULE':'off', 'GOTOOLCHAIN':'local', 'GOPROXY':'off',
        'GOSUMDB':'off', 'CGO_ENABLED':'0', 'GOMAXPROCS':'2', 'GOMEMLIMIT':'256MiB'}.items():
        command += ['--setenv', name, value]
    # Fixed trusted shell commands; model bytes and function identifiers never become shell text.
    command += ['/usr/bin/sh', '-ec', '/toolchain/bin/go build -p=1 -o /tmp/inspect /input/inspect.go\n/tmp/inspect /input/candidate.go\ncp /input/candidate.go /input/candidate_test.go /work/\nexec /toolchain/bin/go test -json -vet=off -p=1 -timeout=5s .']
    return command

def limit_process():
    resource.setrlimit(resource.RLIMIT_CPU, (LIMITS['cpu_seconds_per_process'], LIMITS['cpu_seconds_per_process']))
    resource.setrlimit(resource.RLIMIT_AS, (LIMITS['address_space_bytes_per_process'], LIMITS['address_space_bytes_per_process']))
    resource.setrlimit(resource.RLIMIT_FSIZE, (LIMITS['file_size_bytes'], LIMITS['file_size_bytes']))
    resource.setrlimit(resource.RLIMIT_NOFILE, (LIMITS['open_files'], LIMITS['open_files']))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))

def classify_test_events(events: list[dict]) -> dict:
    compiled = not any(event.get('Action') == 'build-fail' or event.get('FailedBuild') for event in events)
    passed = {e.get('Test', '').split('/', 1)[-1] for e in events if e.get('Action') == 'pass' and '/' in e.get('Test', '')}
    failed = {e.get('Test', '').split('/', 1)[-1] for e in events if e.get('Action') == 'fail' and '/' in e.get('Test', '')}
    ran = {e.get('Test', '').split('/', 1)[-1] for e in events if e.get('Action') == 'run' and '/' in e.get('Test', '')}
    return {'compile_failed': not compiled, 'boundary_tests_run': len(set(BOUNDARIES) & ran),
        'boundary_outcomes': {name: 'passed' if name in passed else 'failed' if name in failed else 'not_run_compile_failure' if not compiled else 'not_run_or_interrupted' for name in BOUNDARIES}}

def execute(code: str, case_id: str, function: str) -> dict:
    source, package = scaffold(code, case_id)
    with tempfile.TemporaryDirectory(prefix='ac1-q9-go-') as temporary:
        temporary = Path(temporary); inputs = temporary / 'input'; inputs.mkdir()
        (inputs / 'candidate.go').write_text(source)
        (inputs / 'candidate_test.go').write_text(harness(case_id, function, package))
        (inputs / 'inspect.go').write_text(INSPECTOR)
        command = sandbox_command(inputs); start = time.monotonic(); timed_out = False
        with (temporary / 'output.log').open('w+b') as output:
            process = subprocess.Popen(command, stdout=output, stderr=subprocess.STDOUT, preexec_fn=limit_process, start_new_session=True)
            try: exit_code = process.wait(timeout=LIMITS['wall_seconds'])
            except subprocess.TimeoutExpired:
                timed_out = True; os.killpg(process.pid, signal.SIGKILL); exit_code = process.wait(timeout=5)
            output.seek(0); raw = output.read(256 * 1024 + 1); truncated = len(raw) > 256 * 1024
        log = raw[:256 * 1024].decode(errors='replace'); events = []
        for line in log.splitlines():
            try: events.append(json.loads(line))
            except json.JSONDecodeError: pass
        passed_names = {e.get('Test', '').split('/', 1)[-1] for e in events if e.get('Action') == 'pass' and '/' in e.get('Test', '')}
        return {'timestamp': timestamp(), 'exit_code': exit_code, 'timed_out': timed_out,
            'seconds': time.monotonic() - start, 'limits': LIMITS, 'network_isolation': '--unshare-all (includes net)',
            'host_home_or_project_mounted': False, 'source_sha256': sha(source), 'candidate_code_sha256': sha(code),
            'boundaries': {name: name in passed_names for name in BOUNDARIES}, **classify_test_events(events), 'log': log, 'log_truncated': truncated,
            'passed': exit_code == 0 and not timed_out and not truncated and set(BOUNDARIES).issubset(passed_names) and 'Q9_AST_GATE_OK' in log}

def main():
    parser = argparse.ArgumentParser(description=__doc__); commands = parser.add_subparsers(dest='command', required=True)
    prepare_parser = commands.add_parser('prepare'); prepare_parser.add_argument('--case', required=True); prepare_parser.add_argument('--block', type=int, required=True)
    prepare_parser.add_argument('--ledger', type=Path, default=DEFAULT_OUTPUT); prepare_parser.add_argument('--directory', type=Path, required=True)
    run_parser = commands.add_parser('run'); run_parser.add_argument('--review', type=Path, required=True); run_parser.add_argument('--output', type=Path, required=True)
    commands.add_parser('probe', help='only trusted framework fixture, never a generated candidate')
    args = parser.parse_args()
    if args.command == 'prepare': print(prepare(args.ledger, args.case, args.block, args.directory)); return
    if args.command == 'probe':
        code = 'func remove(head *Node,v int)*Node{dummy:=&Node{Next:head};p:=dummy;for p.Next!=nil{if p.Next.Val==v{p.Next=p.Next.Next}else{p=p.Next}};return dummy.Next}'
        result = execute(code, 'go-original-1', 'remove'); result['scope'] = 'trusted framework fixture only; no model candidate or inference'
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        review = json.loads(args.review.read_text()); code, record = reviewed_code(review, args.review.parent)
        result = {**execute(code, review['case_id'], review['function_name']), 'case_id': review['case_id'],
            'reply_sha256': sha(record['reply']), 'reviewer': review['reviewer'], 'review_notes': review['notes'],
            'review_sha256': sha(args.review.read_bytes()), 'scope': 'manually reviewed exact generated function; offline synthetic list boundaries'}
        with args.output.open('x') as stream: stream.write(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
        print(json.dumps({k: result[k] for k in ('case_id', 'passed', 'exit_code', 'boundaries')}, ensure_ascii=False))
    if not result['passed']: raise SystemExit(1)

if __name__ == '__main__': main()

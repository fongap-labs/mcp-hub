// Minimal CLI agent for benchmark tests: reports a version and, when run
// with a prompt, echoes it on stdout and writes a file into the workspace.
import { writeFileSync } from 'node:fs';

if (process.argv.includes('--version')) {
  process.stdout.write('fixture-agent 9.9.9\n');
  process.exit(0);
}
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  writeFileSync('agent-output.txt', 'handled: ' + input);
  process.stdout.write(JSON.stringify({ echoed: input }));
});

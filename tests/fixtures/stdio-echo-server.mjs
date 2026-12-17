/* Test fixture: a minimal stdio MCP server that echoes request params. */
let buffer = '';
process.stdin.on('data', chunk => {
  buffer += chunk.toString();
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    if (message.id === undefined) continue;
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { echo: message.params } }) + '\n');
  }
});

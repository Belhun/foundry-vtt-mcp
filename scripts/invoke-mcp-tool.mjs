/**
 * Invoke a Foundry MCP tool via the backend control channel (127.0.0.1:31414).
 */
import net from 'net';

const CONTROL_HOST = '127.0.0.1';
const CONTROL_PORT = 31414;
const toolName = process.argv[2];
const argsJson = process.argv[3] || '{}';

if (!toolName) {
  console.error('Usage: node scripts/invoke-mcp-tool.mjs <toolName> [jsonArgs]');
  process.exit(1);
}

const args = JSON.parse(argsJson);
const id = Math.random().toString(36).slice(2);
const req = { id, method: 'call_tool', params: { name: toolName, args } };

const socket = net.createConnection({ host: CONTROL_HOST, port: CONTROL_PORT }, () => {
  socket.write(JSON.stringify(req) + '\n', 'utf8');
});

let buffer = '';
const timeout = setTimeout(() => {
  console.error('Timeout waiting for backend response');
  socket.destroy();
  process.exit(1);
}, 60000);

socket.on('data', chunk => {
  buffer += chunk.toString('utf8');
  let idx;
  while ((idx = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.id !== id) continue;
    clearTimeout(timeout);
    if (msg.error) {
      console.error(msg.error.message || JSON.stringify(msg.error));
      process.exit(1);
    }
    const text = msg.result?.content?.[0]?.text;
    console.log(text ?? JSON.stringify(msg.result, null, 2));
    socket.end();
    process.exit(0);
  }
});

socket.on('error', err => {
  clearTimeout(timeout);
  console.error(err.message);
  process.exit(1);
});

// Real-time updates using Server-Sent Events (SSE).
// Events contain NO personal data - only "something changed" hints. Browsers then re-fetch
// the data they are allowed to see through the normal authenticated API.
const clients = new Set();

function handler(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write('retry: 3000\n\n');
  clients.add(res);
  req.on('close', () => clients.delete(res));
}

function broadcast(evt) {
  const data = `data: ${JSON.stringify({ ...evt, ts: Date.now() })}\n\n`;
  for (const c of clients) { try { c.write(data); } catch {} }
}

setInterval(() => {
  for (const c of clients) { try { c.write(': ping\n\n'); } catch {} }
}, 25000).unref();

module.exports = { handler, broadcast, count: () => clients.size };

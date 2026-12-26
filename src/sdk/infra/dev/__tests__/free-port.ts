import * as net from 'net';

const FIRST = 20_000;
const COUNT = 12_000;

/**
 * A port on which nothing listens. It lies below the range from which the
 * system gives ports to `listen(0)` and to connections, so no other test gets
 * it by itself between this answer and the start of the server.
 */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = FIRST + Math.floor(Math.random() * COUNT);
    if (await canListen(port)) {
      return port;
    }
  }
}

async function canListen(port: number): Promise<boolean> {
  return await new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, () => probe.close(() => resolve(true)));
  });
}

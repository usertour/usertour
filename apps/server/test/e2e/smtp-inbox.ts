import { once } from 'node:events';
import { type AddressInfo, createServer, type Socket } from 'node:net';
import { createInterface } from 'node:readline';

/** A loopback-only SMTP peer. Script the reply after DATA, including a lost acknowledgement. */
export async function startSmtpInbox() {
  const sockets = new Set<Socket>();
  const messages: string[] = [];
  const commands: string[] = [];
  const replies: (451 | 550 | 'disconnect')[] = [];

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    const lines = createInterface({ input: socket, crlfDelay: Number.POSITIVE_INFINITY });
    lines.on('error', () => socket.destroy());
    let data: string[] | undefined;
    socket.write('220 localhost ESMTP\r\n');
    lines.on('line', (line) => {
      if (data) {
        if (line !== '.') {
          data.push(line);
          return;
        }
        messages.push(data.join('\r\n'));
        data = undefined;
        const reply = replies.shift() ?? 250;
        if (reply === 'disconnect') return socket.destroy();
        socket.write(`${reply} test response\r\n`);
        return;
      }

      const command = line.split(' ', 1)[0].toUpperCase();
      commands.push(command);
      switch (command) {
        case 'EHLO':
          // Offer authentication even though this listener cannot upgrade to TLS.
          socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
          break;
        case 'DATA':
          data = [];
          socket.write('354 send message\r\n');
          break;
        case 'QUIT':
          socket.end('221 goodbye\r\n');
          break;
        case 'HELO':
        case 'MAIL':
        case 'RCPT':
        case 'RSET':
          socket.write('250 OK\r\n');
          break;
        default:
          socket.write('502 unsupported command\r\n');
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  return {
    port: (server.address() as AddressInfo).port,
    messages,
    commands,
    replies,
    async close() {
      const closed = once(server, 'close');
      server.close();
      for (const socket of sockets) socket.destroy();
      await closed;
    },
  };
}

import dgram from "node:dgram";
import net from "node:net";
import tls from "node:tls";

const connectionError = (kind: string): Error =>
  new Error(
    `Hermetic Test attempted a process-external ${kind} connection. ` +
      "Use an in-process adapter or move the test to a Local Environment Test.",
  );

const rejectConnection = (kind: string) =>
  function reject(): never {
    throw connectionError(kind);
  };

Object.defineProperty(net, "connect", { configurable: true, value: rejectConnection("socket") });
Object.defineProperty(net, "createConnection", {
  configurable: true,
  value: rejectConnection("socket"),
});
Object.defineProperty(tls, "connect", { configurable: true, value: rejectConnection("TLS") });
const createSocket = dgram.createSocket.bind(dgram);
Object.defineProperty(dgram, "createSocket", {
  configurable: true,
  value: (...args: Parameters<typeof dgram.createSocket>) => {
    const socket = createSocket(...args);
    Object.defineProperty(socket, "connect", { value: rejectConnection("UDP") });
    Object.defineProperty(socket, "send", { value: rejectConnection("UDP") });
    return socket;
  },
});

Object.defineProperty(globalThis, "fetch", {
  configurable: true,
  writable: true,
  value: async () => {
    throw connectionError("fetch");
  },
});

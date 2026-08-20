import dgram from "node:dgram";
import net from "node:net";
import { expect, it } from "vitest";

it("rejects a loopback socket", () => {
  expect(() => net.connect(9, "127.0.0.1")).toThrow("process-external socket connection");
});

it("rejects a UDP datagram", () => {
  const socket = dgram.createSocket("udp4");
  try {
    expect(() => socket.send("probe", 9, "127.0.0.1")).toThrow("process-external UDP connection");
  } finally {
    socket.close();
  }
});

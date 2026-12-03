import { once } from "node:events";
import { Duplex } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { createWebhookServer } from "../src/core/webhook.ts";

function setup() {
  const handleUpdate = vi.fn(async () => {});
  const acknowledged = vi.fn();
  const server = createWebhookServer({ secret: "test_secret", handleUpdate, acknowledged });

  async function send(body: string, token = "test_secret") {
    // Exercise Node's HTTP parser and response without opening a real socket.
    const writes: string[] = [];
    const socket = new Duplex({
      read() {},
      write(chunk: Buffer, _encoding, done) {
        writes.push(chunk.toString());
        done();
      },
    });
    const finished = once(socket, "finish");
    server.emit("connection", socket);
    socket.push(Buffer.from([
      "POST /telegram/webhook HTTP/1.1",
      "Host: localhost",
      "Connection: close",
      `X-Telegram-Bot-Api-Secret-Token: ${token}`,
      `Content-Length: ${Buffer.byteLength(body)}`,
      "",
      body,
    ].join("\r\n")));

    await finished;
    return writes.join("").split("\r\n")[0];
  }

  return { send, handleUpdate, acknowledged };
}

describe("webhook", () => {
  it("rejects a wrong or absent secret before processing the update", async () => {
    const { send, handleUpdate, acknowledged } = setup();
    expect(await send('{"update_id":17}', "fake_secret")).toBe("HTTP/1.1 401 Unauthorized");
    expect(await send('{"update_id":17}', "")).toBe("HTTP/1.1 401 Unauthorized");
    expect(handleUpdate).not.toHaveBeenCalled();
    expect(acknowledged).not.toHaveBeenCalled();
  });

  it.each(["invalid json", "null", "{}", '{"update_id":"17"}'])("rejects invalid updates", async (body) => {
    const { send, handleUpdate, acknowledged } = setup();
    expect(await send(body)).toBe("HTTP/1.1 400 Bad Request");
    expect(handleUpdate).not.toHaveBeenCalled();
    expect(acknowledged).not.toHaveBeenCalled();
  });

  it("only acknowledges after the handler completes and the HTTP response finishes", async () => {
    const { send, handleUpdate, acknowledged } = setup();
    const order: string[] = [];
    handleUpdate.mockImplementation(async () => {
      expect(acknowledged).not.toHaveBeenCalled();
      order.push("handled");
    });
    acknowledged.mockImplementation(() => order.push("acknowledged"));

    expect(await send('{"update_id":17}')).toBe("HTTP/1.1 200 OK");
    expect(handleUpdate).toHaveBeenCalledExactlyOnceWith({ update_id: 17 });
    expect(acknowledged).toHaveBeenCalledExactlyOnceWith(17);
    expect(order).toEqual(["handled", "acknowledged"]);
  });
});

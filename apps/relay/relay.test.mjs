import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import WebSocket from "ws";
import { FRAME, createRelay } from "./relay.mjs";

const DAY = 24 * 60 * 60 * 1000;
const running = [];

after(() => {
  for (const { server, dir } of running) {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function startRelay({ limits = {}, dir, movedTo } = {}) {
  const clock = { now: Date.UTC(2026, 0, 1) };
  const dataDir = dir ?? fs.mkdtempSync(path.join(os.tmpdir(), "relay-"));
  const server = createRelay({
    dataDir,
    limits,
    movedTo,
    now: () => clock.now,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  running.push({ server, dir: dataDir });
  const port = server.address().port;
  return {
    server,
    clock,
    dataDir,
    http: `http://127.0.0.1:${port}`,
    ws: `ws://127.0.0.1:${port}`,
  };
}

const hex = (bytes) => randomBytes(bytes).toString("hex");

async function createProject(relay, token = hex(32)) {
  const id = hex(16);
  const accessHash = createHash("sha256").update(token).digest("hex");
  const res = await fetch(`${relay.http}/p/${id}`, {
    method: "POST",
    body: JSON.stringify({ accessHash }),
  });
  return { id, token, status: res.status };
}

function decode(data) {
  const type = data[0];
  if (type === FRAME.CHAT) {
    return {
      kind: "chat",
      seq: Number(data.readBigUInt64BE(1)),
      at: Number(data.readBigUInt64BE(9)),
      bytes: [...data.subarray(17)],
    };
  }
  if (type === FRAME.AWARENESS) {
    return { kind: "awareness", bytes: [...data.subarray(1)] };
  }
  return {
    kind: type === FRAME.UPDATE ? "update" : "snapshot",
    seq: Number(data.readBigUInt64BE(1)),
    bytes: [...data.subarray(9)],
  };
}

/** A sync client that records everything it receives. */
async function connect(relay, id, token, protocol = 2) {
  const ws = new WebSocket(`${relay.ws}/p/${id}/sync`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "Latex4All-Protocol": String(protocol),
    },
  });
  const received = [];
  const waiters = [];
  ws.on("message", (data, isBinary) => {
    received.push(
      isBinary
        ? decode(data)
        : { kind: "json", ...JSON.parse(data.toString()) },
    );
    for (const waiter of waiters.splice(0)) waiter();
  });
  await once(ws, "open");
  const client = {
    ws,
    received,
    /** The first message from now on matching `predicate`. */
    async next(predicate) {
      const start = received.length;
      for (;;) {
        const found = received.slice(start).find(predicate);
        if (found) return found;
        await new Promise((resolve) => waiters.push(resolve));
      }
    },
    hello(after = 0, chatAfter) {
      const caughtUp = client.next((m) => m.type === "caught-up");
      ws.send(JSON.stringify({ type: "hello", after, chatAfter }));
      return caughtUp;
    },
    chat(bytes) {
      const ack = client.next(
        (m) => m.type === "chat-ack" || m.type === "chat-error",
      );
      ws.send(Buffer.concat([Buffer.from([FRAME.CHAT]), Buffer.from(bytes)]));
      return ack;
    },
    update(bytes) {
      const ack = client.next((m) => m.type === "ack" || m.type === "error");
      ws.send(Buffer.concat([Buffer.from([FRAME.UPDATE]), Buffer.from(bytes)]));
      return ack;
    },
    snapshot(upTo, bytes) {
      const ack = client.next((m) => m.type === "snapshot-ack");
      const header = Buffer.alloc(9);
      header[0] = FRAME.SNAPSHOT;
      header.writeBigUInt64BE(BigInt(upTo), 1);
      ws.send(Buffer.concat([header, Buffer.from(bytes)]));
      return ack;
    },
    close() {
      ws.close();
      return once(ws, "close");
    },
  };
  return client;
}

/** HTTP status of a refused WebSocket upgrade, or "open". */
function attempt(url, headers = {}) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    ws.on("unexpected-response", (_req, res) => resolve(res.statusCode));
    ws.on("open", () => {
      ws.close();
      resolve("open");
    });
    ws.on("error", () => {});
  });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

test("says where it lives once it has moved", async () => {
  const here = await startRelay();
  assert.deepEqual(await (await fetch(`${here.http}/relay.json`)).json(), {
    relay: null,
    protocol: 2,
  });
  const moved = await startRelay({ movedTo: "https://relay.example.org" });
  const answer = await (await fetch(`${moved.http}/relay.json`)).json();
  assert.equal(answer.relay, "https://relay.example.org");
});

test("creating projects and checking access", async () => {
  const relay = await startRelay();
  const project = await createProject(relay);
  assert.equal(project.status, 201);

  const again = await fetch(`${relay.http}/p/${project.id}`, {
    method: "POST",
    body: JSON.stringify({ accessHash: "a".repeat(64) }),
  });
  assert.equal(again.status, 409);
  const bad = await fetch(`${relay.http}/p/${hex(16)}`, {
    method: "POST",
    body: "{}",
  });
  assert.equal(bad.status, 400);

  const url = `${relay.ws}/p/${project.id}/sync`;
  assert.equal(await attempt(url), 401);
  assert.equal(await attempt(url, { Authorization: `Bearer ${hex(32)}` }), 401);
  assert.equal(
    await attempt(`${relay.ws}/p/${hex(16)}/sync`, {
      Authorization: `Bearer ${project.token}`,
    }),
    404,
  );
  assert.equal(
    await attempt(url, { Authorization: `Bearer ${project.token}` }),
    "open",
  );
});

test("keeps updates for whoever connects later, and passes them on live", async () => {
  const relay = await startRelay();
  const { id, token } = await createProject(relay);

  const a = await connect(relay, id, token);
  assert.equal((await a.hello()).seq, 0);
  assert.equal((await a.update([1, 1])).seq, 1);
  assert.equal((await a.update([2, 2])).seq, 2);
  a.ws.send(Buffer.from([FRAME.AWARENESS, 9]));

  // B was offline for all of that and still gets it, in order.
  const b = await connect(relay, id, token);
  assert.equal((await b.hello()).seq, 2);
  assert.deepEqual(
    b.received.filter((m) => m.kind === "update"),
    [
      { kind: "update", seq: 1, bytes: [1, 1] },
      { kind: "update", seq: 2, bytes: [2, 2] },
    ],
  );
  // Cursors aren't kept.
  assert.equal(b.received.filter((m) => m.kind === "awareness").length, 0);

  // Both online: live updates and cursors go to the other one only.
  const toB = b.next((m) => m.kind === "update");
  assert.equal((await a.update([3])).seq, 3);
  assert.deepEqual(await toB, { kind: "update", seq: 3, bytes: [3] });
  const cursor = b.next((m) => m.kind === "awareness");
  a.ws.send(Buffer.from([FRAME.AWARENESS, 7]));
  assert.deepEqual((await cursor).bytes, [7]);
  await settle();
  assert.equal(a.received.filter((m) => m.kind === "update").length, 0);

  // Someone who had seen up to 2 only gets 3.
  const c = await connect(relay, id, token);
  const caughtUp = await c.hello(2);
  assert.equal(caughtUp.logEntries, 3);
  assert.equal(caughtUp.logBytes, 5);
  assert.deepEqual(
    c.received.filter((m) => m.kind === "update").map((m) => m.seq),
    [3],
  );

  // What's on disk is exactly what the app sent.
  const log = fs.readFileSync(path.join(relay.dataDir, id, "log.bin"));
  assert.ok(log.includes(Buffer.from([2, 2])));
  for (const client of [a, b, c]) await client.close();
});

test("compacts into a snapshot, and survives a restart", async () => {
  const relay = await startRelay();
  const { id, token } = await createProject(relay);
  const a = await connect(relay, id, token);
  await a.hello();
  for (const n of [1, 2, 3]) await a.update([n]);

  assert.equal((await a.snapshot(5, [0])).ok, false); // beyond what exists
  assert.equal((await a.snapshot(2, [12])).ok, true);
  assert.equal((await a.snapshot(1, [1])).ok, false); // goes backwards
  await a.close();

  relay.server.close();
  const restarted = await startRelay({ dir: relay.dataDir });

  const fresh = await connect(restarted, id, token);
  assert.equal((await fresh.hello(0)).seq, 3);
  assert.deepEqual(
    fresh.received.filter((m) => m.kind !== "json"),
    [
      { kind: "snapshot", seq: 2, bytes: [12] },
      { kind: "update", seq: 3, bytes: [3] },
    ],
  );
  const current = await connect(restarted, id, token);
  await current.hello(2);
  assert.deepEqual(
    current.received.filter((m) => m.kind !== "json").map((m) => m.kind),
    ["update"],
  );
  // New updates carry on from where the log left off.
  assert.equal((await current.update([4])).seq, 4);
  await fresh.close();
  await current.close();

  // A crash halfway through writing an update loses only that update.
  restarted.server.close();
  fs.appendFileSync(
    path.join(relay.dataDir, id, "log.bin"),
    Buffer.from([0, 0, 0, 0, 0, 0, 0, 5, 0, 0, 0, 9, 1]),
  );
  const recovered = await startRelay({ dir: relay.dataDir });
  const after = await connect(recovered, id, token);
  assert.equal((await after.hello(2)).seq, 4);
  assert.equal((await after.update([5])).seq, 5);
  const again = await connect(recovered, id, token);
  await again.hello(3);
  assert.deepEqual(
    again.received.filter((m) => m.kind === "update").map((m) => m.bytes),
    [[4], [5]],
  );
  await after.close();
  await again.close();
});

test("stores binary files, and deletes unused ones after a day", async () => {
  const relay = await startRelay({ limits: { maxFileBytes: 1000 } });
  const { id, token } = await createProject(relay);
  const auth = { Authorization: `Bearer ${token}` };
  const blob = `${relay.http}/p/${id}/blobs/${hex(32)}`;
  const body = randomBytes(600);

  assert.equal((await fetch(blob, { method: "PUT", body })).status, 401);
  assert.equal(
    (await fetch(blob, { method: "PUT", body, headers: auth })).status,
    201,
  );
  assert.equal(
    (await fetch(blob, { method: "PUT", body, headers: auth })).status,
    200,
  );
  const got = await fetch(blob, { headers: auth });
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), body);
  const tooBig = await fetch(`${relay.http}/p/${id}/blobs/${hex(32)}`, {
    method: "PUT",
    body: randomBytes(1001),
    headers: auth,
  });
  assert.equal(tooBig.status, 413);

  const client = await connect(relay, id, token);
  await client.hello();
  client.ws.send(JSON.stringify({ type: "gc", liveBlobs: [] }));
  await settle();
  assert.equal((await fetch(blob, { headers: auth })).status, 200); // too new

  const file = path.join(relay.dataDir, id, "blobs", blob.split("/").pop());
  const old = new Date(relay.clock.now - 2 * DAY);
  fs.utimesSync(file, old, old);
  client.ws.send(JSON.stringify({ type: "gc", liveBlobs: [] }));
  await settle();
  assert.equal((await fetch(blob, { headers: auth })).status, 404);
  await client.close();
});

test("answers an upload of a file it has only once it's all sent", async () => {
  const relay = await startRelay();
  const { id, token } = await createProject(relay);
  const blobPath = `/p/${id}/blobs/${hex(32)}`;
  const body = randomBytes(64 * 1024);
  const auth = { Authorization: `Bearer ${token}` };
  assert.equal(
    (
      await fetch(`${relay.http}${blobPath}`, {
        method: "PUT",
        body,
        headers: auth,
      })
    ).status,
    201,
  );
  // Again, sent slowly: no answer until the last byte is in.
  const { port } = relay.server.address();
  const req = http.request({
    host: "127.0.0.1",
    port,
    path: blobPath,
    method: "PUT",
    headers: { ...auth, "Content-Length": body.length },
  });
  let answered = false;
  const response = new Promise((resolve) =>
    req.on("response", (res) => {
      answered = true;
      res.resume();
      resolve(res.statusCode);
    }),
  );
  req.write(body.subarray(0, 1000));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(answered, false);
  req.end(body.subarray(1000));
  assert.equal(await response, 200);
});

test("enforces the storage limits", async () => {
  const relay = await startRelay({
    limits: { maxProjectBytes: 1000, maxFileBytes: 900, maxTotalBytes: 2000 },
  });
  const { id, token } = await createProject(relay);
  const auth = { Authorization: `Bearer ${token}` };
  const put = (projectId, headers, size) =>
    fetch(`${relay.http}/p/${projectId}/blobs/${hex(32)}`, {
      method: "PUT",
      body: randomBytes(size),
      headers,
    });

  // Figures are refused at the project limit...
  assert.equal((await put(id, auth, 800)).status, 201);
  assert.equal((await put(id, auth, 300)).status, 507);

  // ...but text keeps going a little past it, then stops too.
  const client = await connect(relay, id, token);
  await client.hello();
  assert.equal((await client.update(randomBytes(200))).type, "ack");
  assert.equal((await client.update(randomBytes(200))).code, "quota");
  await client.close();

  // Once the relay as a whole is full, no new projects.
  const second = await createProject(relay);
  const secondAuth = { Authorization: `Bearer ${second.token}` };
  assert.equal((await put(second.id, secondAuth, 900)).status, 201);
  assert.equal((await createProject(relay)).status, 507);
});

test("limits new projects per address per day", async () => {
  const relay = await startRelay({ limits: { projectsPerIpPerDay: 2 } });
  assert.equal((await createProject(relay)).status, 201);
  assert.equal((await createProject(relay)).status, 201);
  assert.equal((await createProject(relay)).status, 429);
  relay.clock.now += DAY;
  assert.equal((await createProject(relay)).status, 201);
});

test("deletes projects nobody has opened for 180 days", async () => {
  const relay = await startRelay();
  const idle = await createProject(relay);
  const active = await createProject(relay);
  const open = await connect(relay, active.id, active.token);
  await open.hello();

  relay.clock.now += 181 * DAY;
  relay.server.sweep();
  const url = (p) => `${relay.ws}/p/${p.id}/sync`;
  assert.equal(
    await attempt(url(idle), { Authorization: `Bearer ${idle.token}` }),
    404,
  );
  // Open right now, so it stays.
  assert.equal(
    await attempt(url(active), { Authorization: `Bearer ${active.token}` }),
    "open",
  );
  await open.close();
});

test("slows a project down once its bandwidth allowance is spent", async () => {
  const relay = await startRelay({
    limits: { projectBytesPerSecond: 100_000, projectBurstBytes: 100_000 },
  });
  // The allowance refills with the clock, so this one needs real time.
  relay.clock.now = Date.now();
  const tick = setInterval(() => {
    relay.clock.now = Date.now();
  }, 10);
  const { id, token } = await createProject(relay);
  const a = await connect(relay, id, token);
  const b = await connect(relay, id, token);
  await a.hello();
  await b.hello();
  try {
    const started = Date.now();
    let received = 0;
    const done = new Promise((resolve) =>
      b.ws.on("message", (data, isBinary) => {
        if (!isBinary || data[0] !== FRAME.AWARENESS) return;
        received += data.length;
        if (received >= 400_000) resolve();
      }),
    );
    for (let i = 0; i < 4; i++) {
      a.ws.send(
        Buffer.concat([Buffer.from([FRAME.AWARENESS]), randomBytes(99_999)]),
      );
    }
    await done;
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 1800, `took ${elapsed}ms`);
  } finally {
    clearInterval(tick);
    await a.close();
    await b.close();
  }
});

test("refuses apps older than the minimum protocol, and says what it is", async () => {
  const relay = await startRelay({ limits: { minProtocol: 2 } });
  const { id, token } = await createProject(relay);
  const url = `${relay.ws}/p/${id}/sync`;
  // An app from before the header existed counts as protocol 1.
  assert.equal(await attempt(url, { Authorization: `Bearer ${token}` }), 426);
  assert.equal(
    await attempt(url, {
      Authorization: `Bearer ${token}`,
      "Latex4All-Protocol": "1",
    }),
    426,
  );
  const client = await connect(relay, id, token, 2);
  const caughtUp = await client.hello();
  assert.equal(caughtUp.minProtocol, 2);
  assert.equal(caughtUp.chatDays, 30);
  await client.close();
});

test("keeps chat for whoever connects later, and passes it on live", async () => {
  const relay = await startRelay();
  const { id, token } = await createProject(relay);
  const a = await connect(relay, id, token);
  await a.hello(0, 0);
  const b = await connect(relay, id, token);
  await b.hello(0, 0);

  const toB = b.next((m) => m.kind === "chat");
  const ack = await a.chat([1, 2, 3]);
  assert.equal(ack.type, "chat-ack");
  assert.equal(ack.seq, 1);
  assert.deepEqual(await toB, {
    kind: "chat",
    seq: 1,
    at: relay.clock.now,
    bytes: [1, 2, 3],
  });
  await a.chat([4]);

  // Later: from where it left off; an app that doesn't ask gets none.
  const c = await connect(relay, id, token);
  await c.hello(0, 1);
  assert.deepEqual(
    c.received.filter((m) => m.kind === "chat").map((m) => m.bytes),
    [[4]],
  );
  const old = await connect(relay, id, token);
  await old.hello(0);
  assert.equal(old.received.filter((m) => m.kind === "chat").length, 0);
  for (const client of [a, b, c, old]) await client.close();
});

test("deletes chat after 30 days, and the oldest past the chat allowance", async () => {
  const relay = await startRelay({
    limits: { maxChatBytes: 100, maxChatMessageBytes: 60 },
  });
  const { id, token } = await createProject(relay);
  const a = await connect(relay, id, token);
  await a.hello(0, 0);
  await a.chat(Buffer.alloc(30, 1));
  await a.chat(Buffer.alloc(30, 2));
  // Too big for what's left: the first message makes way.
  await a.chat(Buffer.alloc(30, 3));
  assert.equal((await a.chat(Buffer.alloc(61))).code, "too-large");
  await a.close();

  const b = await connect(relay, id, token);
  await b.hello(0, 0);
  assert.deepEqual(
    b.received.filter((m) => m.kind === "chat").map((m) => m.seq),
    [2, 3],
  );
  await b.close();
  await settle();

  // A month on, the sweep clears it even though nobody opened the project,
  // and numbering carries on.
  relay.clock.now += 31 * DAY;
  relay.server.sweep();
  const chat = path.join(relay.dataDir, id, "chat.bin");
  assert.equal(fs.statSync(chat).size, 0);
  const c = await connect(relay, id, token);
  await c.hello(0, 0);
  assert.equal(c.received.filter((m) => m.kind === "chat").length, 0);
  assert.equal((await c.chat([9])).seq, 4);
  await c.close();
});

test("tells apps how full the project and the relay are, not counting chat", async () => {
  const relay = await startRelay({
    limits: { maxProjectBytes: 1000, maxTotalBytes: 1000 },
  });
  const { id, token } = await createProject(relay);
  const a = await connect(relay, id, token);
  const caughtUp = await a.hello(0, 0);
  assert.equal(caughtUp.projectBytes, 0);
  assert.equal(caughtUp.maxProjectBytes, 1000);
  assert.equal(caughtUp.relayNearlyFull, false);

  assert.equal((await a.update(Buffer.alloc(88))).projectBytes, 100);
  // Chat has its own allowance: the project is still at 100.
  await a.chat(Buffer.alloc(500));
  assert.equal((await a.update(Buffer.alloc(8))).projectBytes, 120);
  await a.close();

  // 640 of the relay's 1000 so far; past 90% it says so.
  const b = await connect(relay, id, token);
  assert.equal((await b.hello()).relayNearlyFull, false);
  await b.chat(Buffer.alloc(300));
  await b.close();
  const c = await connect(relay, id, token);
  assert.equal((await c.hello()).relayNearlyFull, true);
  await c.close();
});

test("bug reports are kept with their screenshots, and capped", async () => {
  const relay = await startRelay({ limits: { reportsPerIpPerDay: 2 } });
  const png = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");
  const post = (body) =>
    fetch(`${relay.http}/reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const res = await post({
    text: "The map shrinks",
    contact: "me@example.com",
    app: { version: "1.2.120", os: "macos" },
    log: "error: something",
    images: [
      { type: "image/png", data: png },
      { type: "text/html", data: png },
    ],
  });
  assert.equal(res.status, 201);
  const id = await res.text();
  const dir = path.join(relay.dataDir, "reports", id);
  const saved = JSON.parse(
    fs.readFileSync(path.join(dir, "report.json"), "utf8"),
  );
  assert.equal(saved.text, "The map shrinks");
  assert.equal(saved.app.version, "1.2.120");
  assert.deepEqual(saved.images, ["image-1.png"]);
  assert.ok(fs.existsSync(path.join(dir, "image-1.png")));
  // Not a report without text; and only so many a day from one address.
  assert.equal((await post({ text: "  " })).status, 400);
  assert.equal((await post({ text: "again" })).status, 201);
  assert.equal((await post({ text: "too many" })).status, 429);
  // Projects don't see the reports folder.
  assert.equal(await (await fetch(`${relay.http}/health`)).text(), "ok 0\n");
});

test("the reports page needs the password, and holds off guessing", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "relay-"));
  const clock = { now: Date.UTC(2026, 0, 1) };
  const server = createRelay({
    dataDir,
    now: () => clock.now,
    reportsPassword: "s3cret",
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  running.push({ server, dir: dataDir });
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = (pw) => ({
    Authorization: `Basic ${Buffer.from(`x:${pw}`).toString("base64")}`,
  });
  await fetch(`${base}/reports`, {
    method: "POST",
    body: JSON.stringify({
      text: "<script>alert(1)</script> broken",
      images: [{ type: "image/png", data: "iVBORw0KGgo=" }],
    }),
  });
  assert.equal((await fetch(`${base}/reports/admin`)).status, 401);
  const ok = await fetch(`${base}/reports/admin`, { headers: auth("s3cret") });
  assert.equal(ok.status, 200);
  const html = await ok.text();
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt; broken"));
  assert.ok(!html.includes("<script>alert(1)"));
  const id = html.match(/\/reports\/admin\/([^/"]+)\/image-1\.png/)[1];
  const img = await fetch(`${base}/reports/admin/${id}/image-1.png`, {
    headers: auth("s3cret"),
  });
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.equal(
    (
      await fetch(`${base}/reports/admin/${id}/../../x`, {
        headers: auth("s3cret"),
      })
    ).status,
    404,
  );
  // Ten wrong guesses lock the address out for an hour, right password too.
  for (let i = 0; i < 10; i++) {
    assert.equal(
      (await fetch(`${base}/reports/admin`, { headers: auth("nope") })).status,
      401,
    );
  }
  assert.equal(
    (await fetch(`${base}/reports/admin`, { headers: auth("s3cret") })).status,
    429,
  );
  clock.now += 61 * 60 * 1000;
  assert.equal(
    (await fetch(`${base}/reports/admin`, { headers: auth("s3cret") })).status,
    200,
  );
  // Deleting a report.
  const del = await fetch(`${base}/reports/admin/${id}/delete`, {
    method: "POST",
    headers: auth("s3cret"),
    redirect: "manual",
  });
  assert.equal(del.status, 303);
  assert.ok(!fs.existsSync(path.join(dataDir, "reports", id)));
});

test("no password set, no reports page", async () => {
  const relay = await startRelay();
  assert.equal((await fetch(`${relay.http}/reports/admin`)).status, 404);
});

test("the sync's switch: behind the password, kept across restarts, and the sync's last visit shows", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "relay-"));
  const clock = { now: Date.UTC(2026, 0, 1) };
  const start = async () => {
    const server = createRelay({
      dataDir,
      now: () => clock.now,
      reportsPassword: "s3cret",
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    running.push({ server, dir: dataDir });
    return `http://127.0.0.1:${server.address().port}`;
  };
  const auth = {
    Authorization: `Basic ${Buffer.from("x:s3cret").toString("base64")}`,
  };
  let base = await start();
  assert.equal((await fetch(`${base}/reports/admin/sync/state`)).status, 401);
  const state = async () =>
    (
      await fetch(`${base}/reports/admin/sync/state?note=watching`, {
        headers: auth,
      })
    ).json();
  assert.deepEqual(await state(), { paused: false, changedAt: null });
  const pause = await fetch(`${base}/reports/admin/sync/pause`, {
    method: "POST",
    headers: auth,
    redirect: "manual",
  });
  assert.equal(pause.status, 303);
  assert.equal((await state()).paused, true);
  clock.now += 40_000;
  const page = await (
    await fetch(`${base}/reports/admin/sync`, { headers: auth })
  ).text();
  assert.ok(page.includes("Paused"));
  assert.ok(page.includes("40 s ago (watching)"));
  // A restarted relay remembers.
  base = await start();
  assert.equal((await state()).paused, true);
  await fetch(`${base}/reports/admin/sync/resume`, {
    method: "POST",
    headers: auth,
    redirect: "manual",
  });
  assert.equal((await state()).paused, false);
});

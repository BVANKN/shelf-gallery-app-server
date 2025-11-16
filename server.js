// server.js
// Minimal Node.js backend for POC device registration, status & WebRTC signaling.

const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const cors = require("cors");

// -----------------------------------------------------------------------------
// Setup
// -----------------------------------------------------------------------------

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: "/ws" });

app.use(cors());
app.use(express.json());

// In‑memory device store (POC only):
// Map<deviceName, { email, deviceName, online, ws, lastSeen }>
const devices = new Map();

function log(...args) {
  console.log(new Date().toISOString(), "-", ...args);
}

// -----------------------------------------------------------------------------
// REST APIs
// -----------------------------------------------------------------------------

// 1) Device registration
app.post("/api/devices/register", (req, res) => {
  const { email, deviceName } = req.body || {};

  if (!email || !deviceName) {
    return res
      .status(400)
      .json({ error: "email and deviceName are required" });
  }

  const existing = devices.get(deviceName);
  if (existing && existing.email !== email) {
    return res
      .status(409)
      .json({ error: "deviceName is already registered to another email" });
  }

  devices.set(deviceName, {
    email,
    deviceName,
    online: existing ? existing.online : false,
    ws: existing ? existing.ws : null,
    lastSeen: new Date().toISOString(),
  });

  log("REGISTER_DEVICE", { email, deviceName });
  return res.json({ ok: true });
});

// 2) Device status by email
app.get("/api/devices", (req, res) => {
  const { email } = req.query;

  if (!email) {
    return res.status(400).json({ error: "email is required" });
  }

  const list = [];
  devices.forEach((dev) => {
    if (dev.email === email) {
      list.push({
        deviceName: dev.deviceName,
        online: dev.online,
        lastSeen: dev.lastSeen,
      });
    }
  });

  log("GET_DEVICES_FOR_EMAIL", { email, count: list.length });
  return res.json({ devices: list });
});

// 3) WebRTC feasibility check
app.post("/api/webrtc/check", (req, res) => {
  const { fromDevice, toDevice } = req.body || {};

  if (!fromDevice || !toDevice) {
    return res
      .status(400)
      .json({ error: "fromDevice and toDevice are required" });
  }

  const from = devices.get(fromDevice);
  const to = devices.get(toDevice);

  let possible = true;
  const reasons = [];

  if (!from) {
    possible = false;
    reasons.push("fromDevice not registered");
  }
  if (!to) {
    possible = false;
    reasons.push("toDevice not registered");
  }
  if (from && !from.online) {
    possible = false;
    reasons.push("fromDevice offline");
  }
  if (to && !to.online) {
    possible = false;
    reasons.push("toDevice offline");
  }
  if (fromDevice === toDevice) {
    possible = false;
    reasons.push("cannot share with the same device");
  }

  log("WEBRTC_CHECK", { fromDevice, toDevice, possible, reasons });
  return res.json({ possible, reasons });
});

// -----------------------------------------------------------------------------
// WebSocket handling for device presence & signaling
// -----------------------------------------------------------------------------

wss.on("connection", (ws) => {
  log("WS_CONNECT", "waiting for IDENTIFY message from client");
  ws.isAlive = true;

  ws.on("pong", () => {
    ws.isAlive = true;
  });

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch (err) {
      log("WS_INVALID_JSON", raw.toString());
      return;
    }

    const { type } = msg;

    // Identify which device this socket belongs to
    if (type === "identify") {
      const { deviceName, email } = msg;

      if (!deviceName || !email) {
        log("IDENTIFY_INVALID", "missing email or deviceName");
        ws.send(
          JSON.stringify({
            type: "error",
            reason: "email and deviceName are required in identify",
          })
        );
        return;
      }

      let dev = devices.get(deviceName);
      if (!dev) {
        dev = {
          email,
          deviceName,
          online: true,
          ws,
          lastSeen: new Date().toISOString(),
        };
      } else {
        dev.email = email;
        dev.ws = ws;
        dev.online = true;
        dev.lastSeen = new Date().toISOString();
      }

      devices.set(deviceName, dev);
      ws.deviceName = deviceName;

      log("IDENTIFY_OK", { email, deviceName });
      ws.send(JSON.stringify({ type: "identified", deviceName }));
      return;
    }

    // Forward signaling messages between devices
    if (type === "signal") {
      const fromDevice = ws.deviceName;
      const { toDevice, payload } = msg;

      if (!fromDevice) {
        log("SIGNAL_BEFORE_IDENTIFY");
        ws.send(
          JSON.stringify({
            type: "error",
            reason: "identify first before sending signaling",
          })
        );
        return;
      }

      if (!toDevice) {
        ws.send(
          JSON.stringify({
            type: "error",
            reason: "toDevice is required for signaling",
          })
        );
        return;
      }

      const target = devices.get(toDevice);
      if (!target || !target.online || !target.ws) {
        log("SIGNAL_TARGET_UNAVAILABLE", { fromDevice, toDevice });
        ws.send(
          JSON.stringify({
            type: "signal-delivery-failed",
            toDevice,
          })
        );
        return;
      }

      log("FORWARD_SIGNAL", { fromDevice, toDevice });
      target.ws.send(
        JSON.stringify({
          type: "signal",
          fromDevice,
          payload,
        })
      );
      return;
    }

    // Optional: mark the beginning of WebRTC/file transfer flow in logs
    if (type === "webrtc-start") {
      const fromDevice = ws.deviceName;
      const { toDevice } = msg;
      log("WEBRTC_START", { fromDevice, toDevice });
      return;
    }

    log("WS_UNKNOWN_TYPE", type);
  });

  ws.on("close", () => {
    const name = ws.deviceName;
    if (name) {
      const dev = devices.get(name);
      if (dev && dev.ws === ws) {
        dev.online = false;
        dev.ws = null;
        dev.lastSeen = new Date().toISOString();
        devices.set(name, dev);
        log("WS_CLOSE", { deviceName: name, status: "marked offline" });
      }
    } else {
      log("WS_CLOSE_UNIDENTIFIED");
    }
  });

  ws.on("error", (err) => {
    log("WS_ERROR", err.message);
  });
});

// Heartbeat to detect dead connections (explicit wait state in logs)
const interval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) {
      log("WS_HEARTBEAT_TIMEOUT", { deviceName: ws.deviceName });
      return ws.terminate();
    }
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

wss.on("close", () => clearInterval(interval));

// -----------------------------------------------------------------------------
// Start server
// -----------------------------------------------------------------------------

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  log("SERVER_START", `Listening on port ${PORT}`);
  log("STATE_WAITING", "Ready for device registration and WebSocket clients");
});

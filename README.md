# POC Device Server

Backend for a proof-of-concept **device-to-device file sharing** system.
This service handles:

- Device registration (email + unique device name)
- Presence tracking via WebSockets
- WebRTC signaling between devices (offer/answer/ICE) so clients can send files over peer‑to‑peer data channels

> ⚠️ This is a POC. Data is stored only in memory, there is no auth, and it is **not** production ready.

## Tech Stack

- Node.js (>= 18)
- Express – HTTP API
- ws – WebSocket server
- cors – CORS support
- In‑memory store (no database)

## Getting Started

```bash
# install dependencies
npm install

# start server
npm start
```

By default the server listens on port **4000**.
You can override it with the `PORT` env variable if your host requires a specific port.

## Project Structure

```text
.
├── server.js      # main HTTP + WebSocket server
├── package.json   # dependencies & scripts
└── README.md      # project docs
```

## REST API

### POST /api/devices/register

Register or update a device.

**Body**

```json
{
  "email": "user@example.com",
  "deviceName": "sid-phone"
}
```

**Response**

```json
{ "ok": true }
```

---

### GET /api/devices?email={email}

Get all devices registered for a given email.

**Example**

`GET /api/devices?email=user@example.com`

**Response**

```json
{
  "devices": [
    {
      "deviceName": "sid-phone",
      "online": true,
      "lastSeen": "2025-01-01T10:00:00.000Z"
    }
  ]
}
```

---

### POST /api/webrtc/check

Check if a WebRTC connection between two devices is currently possible.

**Body**

```json
{
  "fromDevice": "sid-phone",
  "toDevice": "sid-laptop"
}
```

**Response**

```json
{
  "possible": true,
  "reasons": []
}
```

If `possible` is `false`, `reasons` contains explanations such as
`"fromDevice offline"` or `"toDevice not registered"`.

## WebSocket Protocol

The WebSocket endpoint is:

```text
ws://<host>/ws
```

Every client must:

1. Connect to `/ws`
2. Send an **identify** message
3. Exchange **signal** messages for WebRTC
4. Optionally send a **webrtc-start** marker for logging

### 1. Identify

Sent once per connection so the server knows which device this socket belongs to.

```json
{
  "type": "identify",
  "email": "user@example.com",
  "deviceName": "sid-phone"
}
```

**Server response**

```json
{
  "type": "identified",
  "deviceName": "sid-phone"
}
```

If `email` or `deviceName` is missing, the server replies with:

```json
{
  "type": "error",
  "reason": "email and deviceName are required in identify"
}
```

### 2. Signaling

Use this to relay WebRTC offers/answers/ICE between devices.

**Client → server**

```json
{
  "type": "signal",
  "toDevice": "sid-laptop",
  "payload": {
    "kind": "offer",
    "sdp": "<sdp here>"
  }
}
```

The server forwards it to the target device as:

```json
{
  "type": "signal",
  "fromDevice": "sid-phone",
  "payload": {
    "kind": "offer",
    "sdp": "<sdp here>"
  }
}
```

If the target is offline or unknown, the sender receives:

```json
{
  "type": "signal-delivery-failed",
  "toDevice": "sid-laptop"
}
```

### 3. WebRTC start marker (optional)

This is just for logging / debugging and does not affect routing:

```json
{
  "type": "webrtc-start",
  "toDevice": "sid-laptop"
}
```

## Deployment Notes

- No external services or databases are required.
- Works on platforms that support long‑lived Node.js processes and WebSockets
  (e.g. Render, Railway, Fly.io, etc.).
- For most platforms you can deploy with:
  - `npm install`
  - `npm start`

## Limitations

- In‑memory store only: devices and presence are lost on restart.
- No authentication or rate limiting.
- The actual file transfer happens **in clients** over WebRTC data channels.
  This server only handles registration, presence, and signaling.
- Designed solely for POC / demo / experimentation.

## License

MIT

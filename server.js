const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const ROOMS = ["綜合哈啦一館", "夜貓聽歌房", "北部人", "南部人", "中部人", "東部人"];

const server = http.createServer((req, res) => {
  if (req.url === "/" || req.url.startsWith("/index.html")) {
    const filePath = path.join(__dirname, "index.html");
    fs.readFile(filePath, (err, content) => {
      if (err) {
        res.writeHead(500);
        res.end("讀取 index.html 失敗");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(content);
    });
    return;
  }
  res.writeHead(404);
  res.end("Not Found");
});

const wss = new WebSocketServer({ server });
const clients = new Map();
let seq = 1;

function sendJson(ws, payload) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoom(room, payload) {
  for (const [ws, info] of clients.entries()) {
    if (info.room === room) {
      sendJson(ws, payload);
    }
  }
}

function broadcastRoomUsers(room) {
  const users = [];
  for (const info of clients.values()) {
    if (info.room === room) {
      users.push({ id: info.id, name: info.name, color: info.color, tag: "友" });
    }
  }
  broadcastRoom(room, { type: "users", room, users });
}

function safeText(str, maxLen) {
  return String(str || "").trim().slice(0, maxLen);
}

wss.on("connection", (ws) => {
  const id = `u${seq++}`;
  const info = {
    id,
    name: `星光旅人_${seq - 1}`,
    color: "#0000cc",
    room: ROOMS[0]
  };
  clients.set(ws, info);

  sendJson(ws, { type: "welcome", id, rooms: ROOMS });

  ws.on("message", (raw) => {
    let data;
    try {
      data = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (data.type === "join") {
      const oldRoom = info.room;
      const nextRoom = ROOMS.includes(data.room) ? data.room : ROOMS[0];
      const nextName = safeText(data.name, 14) || info.name;
      const nextColor = /^#[0-9a-fA-F]{6}$/.test(data.color) ? data.color : "#0000cc";
      const renamed = info.name !== nextName;

      info.name = nextName;
      info.color = nextColor;
      info.room = nextRoom;

      if (oldRoom !== nextRoom) {
        broadcastRoom(oldRoom, {
          type: "system",
          text: `「${info.name}」已離開房間，前往 ${nextRoom}。`
        });
        broadcastRoomUsers(oldRoom);
      }

      broadcastRoomUsers(nextRoom);
      broadcastRoom(nextRoom, {
        type: "system",
        text: oldRoom !== nextRoom || !renamed
          ? `歡迎「${info.name}」進入 ${nextRoom}！`
          : `「${info.name}」更新了暱稱。`
      });
      return;
    }

    if (data.type === "chat") {
      const text = safeText(data.text, 200);
      if (!text) return;

      const payload = {
        type: "chat",
        senderId: info.id,
        sender: info.name,
        senderColor: /^#[0-9a-fA-F]{6}$/.test(data.textColor) ? data.textColor : info.color,
        target: safeText(data.target, 14) || "大家",
        action: safeText(data.action, 10) || "說",
        text,
        textColor: /^#[0-9a-fA-F]{6}$/.test(data.textColor) ? data.textColor : "#0000cc",
        isWhisper: Boolean(data.isWhisper && data.target && data.target !== "大家")
      };

      if (payload.isWhisper) {
        for (const [peerWs, peerInfo] of clients.entries()) {
          if (
            peerInfo.room === info.room &&
            (peerInfo.id === info.id || peerInfo.name === payload.target)
          ) {
            sendJson(peerWs, payload);
          }
        }
      } else {
        broadcastRoom(info.room, payload);
      }
    }
  });

  ws.on("close", () => {
    clients.delete(ws);
    broadcastRoomUsers(info.room);
    broadcastRoom(info.room, {
      type: "system",
      text: `「${info.name}」已離線。`
    });
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`星語微風閣 2006 聊天室已啟動：http://localhost:${PORT}`);
});

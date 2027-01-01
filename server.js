const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const ADMIN_PASS = process.env.ADMIN_PASS || "star2006";
const ROOMS = ["綜合哈啦一館", "夜貓聽歌房", "北部人", "南部人", "中部人", "東部人"];
let currentTopic =
  "【站長公告】歡迎光臨星語微風閣！支援多人 WebSocket 連線、六間主題與地區房切換、悄悄話嗶聲與標題閃動提醒，右上角還能打開復古合成背景音樂喔 ( ^_^ )y";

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

function broadcastAll(payload) {
  for (const ws of clients.keys()) {
    sendJson(ws, payload);
  }
}

function broadcastRoom(room, payload) {
  for (const [ws, info] of clients.entries()) {
    if (info.room === room) {
      sendJson(ws, payload);
    }
  }
}

function broadcastRoomCounts() {
  const counts = {};
  for (const r of ROOMS) counts[r] = 0;
  for (const info of clients.values()) {
    if (counts[info.room] !== undefined) {
      counts[info.room]++;
    }
  }
  broadcastAll({ type: "roomCounts", counts });
}

function broadcastRoomUsers(room) {
  const users = [];
  for (const info of clients.values()) {
    if (info.room === room) {
      users.push({
        id: info.id,
        name: info.name,
        color: info.color,
        tag: info.isAdmin ? "站長" : "友"
      });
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
    room: ROOMS[0],
    isAdmin: false,
    kicked: false
  };
  clients.set(ws, info);

  sendJson(ws, { type: "welcome", id, rooms: ROOMS, topic: currentTopic });
  broadcastRoomCounts();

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
      broadcastRoomCounts();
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

      if (text.startsWith("/")) {
        const spaceIdx = text.indexOf(" ");
        const cmd = (spaceIdx === -1 ? text : text.slice(0, spaceIdx)).toLowerCase();
        const arg = spaceIdx === -1 ? "" : text.slice(spaceIdx + 1).trim();

        if (cmd === "/admin") {
          if (arg === ADMIN_PASS) {
            info.isAdmin = true;
            broadcastRoomUsers(info.room);
            sendJson(ws, {
              type: "system",
              text: "站長驗證成功！可用指令：/topic 新公告內容、/kick 對方暱稱"
            });
          } else {
            sendJson(ws, { type: "system", text: "站長密碼錯誤。" });
          }
          return;
        }

        if (cmd === "/topic") {
          if (!info.isAdmin) {
            sendJson(ws, { type: "system", text: "請先輸入 /admin 密碼 驗證站長身分。" });
            return;
          }
          if (!arg) {
            sendJson(ws, { type: "system", text: "用法：/topic 新的跑馬燈公告文字" });
            return;
          }
          currentTopic = arg.slice(0, 120);
          broadcastAll({ type: "topic", topic: currentTopic });
          broadcastAll({
            type: "system",
            text: `站長「${info.name}」更新了跑馬燈公告。`
          });
          return;
        }

        if (cmd === "/kick") {
          if (!info.isAdmin) {
            sendJson(ws, { type: "system", text: "請先輸入 /admin 密碼 驗證站長身分。" });
            return;
          }
          if (!arg) {
            sendJson(ws, { type: "system", text: "用法：/kick 對方暱稱" });
            return;
          }
          let found = false;
          for (const [peerWs, peerInfo] of clients.entries()) {
            if (peerInfo.name === arg && peerInfo.id !== info.id) {
              peerInfo.kicked = true;
              sendJson(peerWs, {
                type: "kicked",
                text: `你已被站長「${info.name}」請出聊天室。`
              });
              peerWs.close();
              found = true;
            }
          }
          if (!found) {
            sendJson(ws, { type: "system", text: `找不到暱稱為「${arg}」的在線網友。` });
          }
          return;
        }
      }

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
    broadcastRoomCounts();
    broadcastRoom(info.room, {
      type: "system",
      text: info.kicked
        ? `「${info.name}」已被站長請出聊天室。`
        : `「${info.name}」已離線。`
    });
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`星語微風閣 2006 聊天室已啟動：http://localhost:${PORT}`);
});

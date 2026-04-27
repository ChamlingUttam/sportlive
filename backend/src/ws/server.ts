import { WebSocket, WebSocketServer } from "ws";
import type { Server as HttpServer, IncomingMessage } from "http";
import { wsArcjet } from "../arcjet";

/* ---------------------------------- */
/* Custom socket type */
/* ---------------------------------- */
interface CustomWebSocket extends WebSocket {
  isAlive: boolean;
  subscriptions: Set<number>;
}

/* ---------------------------------- */
/* Types */
/* ---------------------------------- */
type MatchPayload = Record<string, unknown>;
type CommentaryPayload = Record<string, unknown>;

/* ---------------------------------- */
/* Match subscribers store */
/* ---------------------------------- */
const matchSubscribers: Map<number, Set<CustomWebSocket>> =
  new Map();

/* ---------------------------------- */
/* Subscription logic */
/* ---------------------------------- */
function subscribe(
  matchId: number,
  socket: CustomWebSocket
): void {
  if (!matchSubscribers.has(matchId)) {
    matchSubscribers.set(matchId, new Set());
  }

  matchSubscribers.get(matchId)?.add(socket);
}

function unsubscribe(
  matchId: number,
  socket: CustomWebSocket
): void {
  const subscribers = matchSubscribers.get(matchId);

  if (!subscribers) return;

  subscribers.delete(socket);

  if (subscribers.size === 0) {
    matchSubscribers.delete(matchId);
  }
}

function cleanupSubscriptions(
  socket: CustomWebSocket
): void {
  for (const matchId of socket.subscriptions) {
    unsubscribe(matchId, socket);
  }
}

/* ---------------------------------- */
/* Messaging helpers */
/* ---------------------------------- */
function sendJson(
  socket: CustomWebSocket,
  payload: unknown
): void {
  if (socket.readyState !== WebSocket.OPEN) return;

  socket.send(JSON.stringify(payload));
}

function broadcastToAll(
  wss: WebSocketServer,
  payload: unknown
): void {
  for (const client of wss.clients) {
    if (client.readyState !== WebSocket.OPEN) continue;

    client.send(JSON.stringify(payload));
  }
}

function broadcastToMatch(
  matchId: number,
  payload: unknown
): void {
  const subscribers = matchSubscribers.get(matchId);

  if (!subscribers || subscribers.size === 0) return;

  const message = JSON.stringify(payload);

  for (const client of subscribers) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  }
}

/* ---------------------------------- */
/* Message handler */
/* ---------------------------------- */
function handleMessage(
  socket: CustomWebSocket,
  data: WebSocket.RawData
): void {
  let message: any;

  try {
    message = JSON.parse(data.toString());
  } catch {
    sendJson(socket, {
      type: "error",
      message: "Invalid JSON",
    });
    return;
  }

  if (
    message?.type === "subscribe" &&
    Number.isInteger(message.matchId)
  ) {
    subscribe(message.matchId, socket);
    socket.subscriptions.add(message.matchId);

    sendJson(socket, {
      type: "subscribed",
      matchId: message.matchId,
    });

    return;
  }

  if (
    message?.type === "unsubscribe" &&
    Number.isInteger(message.matchId)
  ) {
    unsubscribe(message.matchId, socket);
    socket.subscriptions.delete(message.matchId);

    sendJson(socket, {
      type: "unsubscribed",
      matchId: message.matchId,
    });
  }
}

/* ---------------------------------- */
/* Attach WebSocket server */
/* ---------------------------------- */
export function attachWebSocketServer(
  server: HttpServer
) {
  const wss = new WebSocketServer({
    noServer: true,
    path: "/ws",
    maxPayload: 1024 * 1024,
  });

  server.on(
    "upgrade",
    async (req, socket, head) => {
      const { pathname } = new URL(
        req.url || "",
        `http://${req.headers.host}`
      );

      if (pathname !== "/ws") {
        return;
      }

      if (wsArcjet) {
        try {
          const decision = await wsArcjet.protect(req);

          if (decision.isDenied()) {
            if (decision.reason.isRateLimit()) {
              socket.write(
                "HTTP/1.1 429 Too Many Requests\r\n\r\n"
              );
            } else {
              socket.write(
                "HTTP/1.1 403 Forbidden\r\n\r\n"
              );
            }

            socket.destroy();
            return;
          }
        } catch (e) {
          console.error(
            "WS upgrade protection error",
            e
          );

          socket.write(
            "HTTP/1.1 500 Internal Server Error\r\n\r\n"
          );

          socket.destroy();
          return;
        }
      }

      wss.handleUpgrade(
        req,
        socket,
        head,
        (ws) => {
          wss.emit("connection", ws, req);
        }
      );
    }
  );

  wss.on(
    "connection",
    async (socket: CustomWebSocket, req: IncomingMessage) => {
      socket.isAlive = true;

      socket.on("pong", () => {
        socket.isAlive = true;
      });

      socket.subscriptions = new Set<number>();

      sendJson(socket, { type: "welcome" });

      socket.on("message", (data) => {
        handleMessage(socket, data);
      });

      socket.on("error", () => {
        socket.terminate();
      });

      socket.on("close", () => {
        cleanupSubscriptions(socket);
      });

      socket.on("error", console.error);
    }
  );

  const interval = setInterval(() => {
    wss.clients.forEach((ws) => {
      const client = ws as CustomWebSocket;

      if (client.isAlive === false) {
        return client.terminate();
      }

      client.isAlive = false;
      client.ping();
    });
  }, 30000);

  wss.on("close", () => clearInterval(interval));

  function broadcastMatchCreated(
    match: MatchPayload
  ): void {
    broadcastToAll(wss, {
      type: "match_created",
      data: match,
    });
  }

  function broadcastCommentary(
    matchId: number,
    comment: CommentaryPayload
  ): void {
    broadcastToMatch(matchId, {
      type: "commentary",
      data: comment,
    });
  }

  return {
    broadcastMatchCreated,
    broadcastCommentary,
  };
}
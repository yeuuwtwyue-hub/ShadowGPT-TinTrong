// ShadowGPT — backend Gemini
// API key chỉ được lưu ở biến môi trường của máy chủ.

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.GEMINI_API_KEY;
const CHAT_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash";
const IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image";

// ĐÃ SỬA: index.html nằm ngay thư mục gốc
const ROOT = __dirname;

const MAX_BODY = 18 * 1024 * 1024;

function send(res, status, data, headers = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    ...headers
  });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  let raw = "";

  for await (const chunk of req) {
    raw += chunk;

    if (raw.length > MAX_BODY) {
      throw new Error("Tệp quá lớn. Hãy gửi ảnh/PDF nhỏ hơn.");
    }
  }

  return JSON.parse(raw || "{}");
}

function apiError(data, fallback) {
  return data?.error?.message || data?.message || fallback;
}

const server = http.createServer(async (req, res) => {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  };

  if (req.method === "OPTIONS") {
    res.writeHead(204, headers);
    return res.end();
  }

  if (req.method === "GET" && req.url === "/api/status") {
    return send(res, 200, {
      ready: !!API_KEY,
      app: "ShadowGPT"
    });
  }

  if (
    req.method === "POST" &&
    (req.url === "/api/chat" || req.url === "/api/image")
  ) {
    if (!API_KEY) {
      return send(res, 500, {
        error: "Máy chủ chưa đặt GEMINI_API_KEY trong phần Secrets."
      });
    }

    try {
      const body = await readBody(req);

      if (req.url === "/api/chat") {
        const history = Array.isArray(body.messages)
          ? body.messages.slice(-16)
          : [];

        const contents = history.map(m => {
          const parts = [];

          if (m.text) {
            parts.push({
              text: String(m.text).slice(0, 12000)
            });
          }

          for (const f of (
            Array.isArray(m.files) ? m.files.slice(0, 4) : []
          )) {
            if (
              f &&
              f.data &&
              f.mimeType &&
              /^(image\/(png|jpeg|webp)|application\/pdf)$/.test(f.mimeType)
            ) {
              parts.push({
                inlineData: {
                  mimeType: f.mimeType,
                  data: f.data
                }
              });
            }
          }

          if (!parts.length) {
            parts.push({ text: " " });
          }

          return {
            role: m.role === "assistant" ? "model" : "user",
            parts
          };
        });

        if (!contents.length) {
          return send(res, 400, {
            error: "Chưa có nội dung để gửi."
          });
        }

        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(CHAT_MODEL)}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": API_KEY
            },
            body: JSON.stringify({
              systemInstruction: {
                parts: [{
                  text: "Bạn là ShadowGPT, trợ lý AI hữu ích, trung thực và thân thiện. Trả lời bằng ngôn ngữ người dùng đang dùng, ưu tiên tiếng Việt rõ ràng, dễ hiểu và phù hợp với lứa tuổi. Khi được gửi ảnh hoặc PDF, hãy phân tích nội dung được cung cấp. Không bịa rằng đã xem tệp nếu không có dữ liệu."
                }]
              },
              contents,
              generationConfig: {
                temperature: 0.7,
                maxOutputTokens: 4096
              }
            })
          }
        );

        const data = await response.json();

        if (!response.ok) {
          return send(res, response.status, {
            error: apiError(data, "Gemini không xử lý được yêu cầu.")
          });
        }

        const reply =
          data.candidates?.[0]?.content?.parts
            ?.filter(p => p.text)
            .map(p => p.text)
            .join("\n") ||
          "AI chưa tạo được câu trả lời.";

        return send(res, 200, { reply });
      }

      const prompt = String(body.prompt || "").trim();

      if (!prompt) {
        return send(res, 400, {
          error: "Hãy nhập mô tả ảnh muốn tạo."
        });
      }

      const input = [{
        type: "text",
        text: "Create an image based on this request. Follow the description carefully: " + prompt
      }];

      if (body.image?.data && body.image?.mimeType) {
        input.push({
          type: "image",
          mime_type: body.image.mimeType,
          data: body.image.data
        });
      }

      const response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": API_KEY
          },
          body: JSON.stringify({
            model: IMAGE_MODEL,
            input
          })
        }
      );

      const data = await response.json();

      if (!response.ok) {
        return send(res, response.status, {
          error: apiError(
            data,
            "Mô hình tạo ảnh không xử lý được yêu cầu. Hãy kiểm tra model/quyền truy cập API."
          )
        });
      }

      let image = data.output_image?.data || null;
      let mimeType = data.output_image?.mime_type || "image/png";
      let text = data.output_text || "";

      if (!image && Array.isArray(data.steps)) {
        for (const step of data.steps) {
          for (const part of (step.content || [])) {
            if (part.type === "image" && part.data) {
              image = part.data;
              mimeType = part.mime_type || mimeType;
            }

            if (part.type === "text" && part.text) {
              text += part.text + "\n";
            }
          }
        }
      }

      if (!image) {
        return send(res, 200, {
          error: text || "AI không trả về ảnh lần này. Hãy thử mô tả lại."
        });
      }

      return send(res, 200, {
        image,
        mimeType,
        text
      });

    } catch (err) {
      return send(res, 400, {
        error: err.message || "Có lỗi khi xử lý yêu cầu."
      });
    }
  }

  // Phục vụ index.html từ thư mục gốc
  let requested;

  try {
    requested = req.url === "/"
      ? "/index.html"
      : decodeURIComponent(req.url.split("?")[0]);
  } catch {
    res.writeHead(400);
    return res.end("Bad Request");
  }

  const file = path.resolve(ROOT, "." + requested);

  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  fs.readFile(file, (err, content) => {
    if (err) {
      res.writeHead(404);
      return res.end("Not found");
    }

    const type = file.endsWith(".html")
      ? "text/html; charset=utf-8"
      : file.endsWith(".js")
      ? "text/javascript; charset=utf-8"
      : file.endsWith(".css")
      ? "text/css; charset=utf-8"
      : "application/octet-stream";

    res.writeHead(200, {
      ...headers,
      "Content-Type": type
    });

    res.end(content);
  });
});

server.listen(PORT, () => {
  console.log(`ShadowGPT chạy tại http://localhost:${PORT}`);
});

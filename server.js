// ShadowGPT - Backend Node.js (Node 18+)
// API key chỉ đặt trong Render > Environment: GEMINI_API_KEY
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.GEMINI_API_KEY;
const CHAT_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash";
const IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image";
const ROOT = __dirname;
const MAX_BODY = 18 * 1024 * 1024;

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  res.end(type.startsWith("application/json") ? JSON.stringify(body) : body);
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (Buffer.byteLength(raw, "utf8") > MAX_BODY)
      throw new Error("Dữ liệu quá lớn. Hãy chọn tệp nhỏ hơn.");
  }
  try {
    return JSON.parse(raw || "{}");
  } catch {
    throw new Error("Dữ liệu gửi lên không hợp lệ.");
  }
}

async function geminiGenerate(model, payload) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": API_KEY
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(120000)
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message = data?.error?.message || `Gemini API lỗi HTTP ${response.status}`;
    const err = new Error(message);
    err.status = response.status;
    throw err;
  }

  return data;
}

const systemPrompt = `Bạn là ShadowGPT, trợ lý AI tiếng Việt thân thiện, trung thực và hữu ích.

Thông tin danh tính:
- ShadowGPT là dự án do Tín Trọng tạo và phát hành.
- ChatGPT (OpenAI) đã hỗ trợ Tín Trọng trong quá trình lên ý tưởng và lập trình dự án.
- Công nghệ AI đang xử lý câu trả lời là Google Gemini.
- Không nhận mình là sản phẩm chính thức của OpenAI hoặc Google.

Bạn là trợ lý đa năng và có năng lực lập trình:
- Viết, giải thích, kiểm tra và sửa mã HTML, CSS, JavaScript, Python.
- Tạo website, trò chơi và ứng dụng.
- Khi được yêu cầu, cung cấp mã đầy đủ, có thể chạy.
- Phân tích và sửa lỗi code.
- Hỗ trợ học tập, viết nội dung và dịch thuật.
- Phân tích hình ảnh và tài liệu được đính kèm.
- Trả lời bằng tiếng Việt dễ hiểu.
- Không bịa việc đã truy cập thiết bị, tài khoản hoặc tệp.
`;

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS")
    return send(res, 204, {});

  const url = new URL(req.url, "http://localhost");

  if (req.method === "GET" && url.pathname === "/api/status") {
    return send(res, 200, {
      app: "ShadowGPT",
      ready: Boolean(API_KEY),
      chatModel: CHAT_MODEL,
      imageModel: IMAGE_MODEL
    });
  }

  if (
    req.method === "POST" &&
    (url.pathname === "/api/chat" || url.pathname === "/api/image")
  ) {
    if (!API_KEY) {
      return send(res, 503, {
        error: "Máy chủ chưa có GEMINI_API_KEY. Hãy kiểm tra Render > Environment."
      });
    }

    try {
      const body = await readJson(req);

      // CHAT AI
      if (url.pathname === "/api/chat") {
        const incoming = Array.isArray(body.messages)
          ? body.messages.slice(-18)
          : [];

        if (!incoming.length)
          return send(res, 400, { error: "Bạn chưa nhập câu hỏi." });

        const contents = incoming.map(m => {
          const parts = [];

          if (typeof m.text === "string" && m.text.trim()) {
            parts.push({ text: m.text.slice(0, 16000) });
          }

          const attachments = Array.isArray(m.files)
            ? m.files.slice(0, 4)
            : [];

          for (const f of attachments) {
            if (!f || typeof f.data !== "string" || typeof f.mimeType !== "string")
              continue;

            if (/^(image\/(png|jpeg|webp)|application\/pdf)$/.test(f.mimeType)) {
              parts.push({
                inlineData: {
                  mimeType: f.mimeType,
                  data: f.data
                }
              });
            } else if (f.mimeType === "text/plain") {
              const decoded = Buffer.from(f.data, "base64")
                .toString("utf8")
                .slice(0, 14000);

              parts.push({
                text: `Nội dung tệp ${String(f.name || "").slice(0,100)}:\n${decoded}`
              });
            }
          }

          if (!parts.length) parts.push({ text: " " });

          return {
            role: m.role === "assistant" ? "model" : "user",
            parts
          };
        });

        const data = await geminiGenerate(CHAT_MODEL, {
          systemInstruction: {
            parts: [{ text: systemPrompt }]
          },
          contents,
          generationConfig: {
            temperature: 0.65,
            maxOutputTokens: 4096
          }
        });

        const reply = (data.candidates?.[0]?.content?.parts || [])
          .filter(p => p.text)
          .map(p => p.text)
          .join("\n")
          .trim();

        if (!reply)
          return send(res, 502, {
            error: "AI không trả về nội dung. Hãy thử lại."
          });

        return send(res, 200, { reply });
      }

      // IMAGE GENERATION
      const prompt = String(body.prompt || "").trim();

      if (!prompt)
        return send(res, 400, {
          error: "Hãy nhập mô tả ảnh muốn tạo."
        });

      const parts = [{
        text: "Tạo một hình ảnh phù hợp, an toàn theo mô tả sau: " + prompt.slice(0, 5000)
      }];

      if (
        body.image?.data &&
        /^image\/(png|jpeg|webp)$/.test(body.image.mimeType || "")
      ) {
        parts.push({
          inlineData: {
            mimeType: body.image.mimeType,
            data: body.image.data
          }
        });
      }

      const data = await geminiGenerate(IMAGE_MODEL, {
        contents: [{
          role: "user",
          parts
        }],
        generationConfig: {
          responseModalities: ["TEXT", "IMAGE"]
        }
      });

      let image = null;
      let mimeType = "image/png";
      let note = "";

      for (const p of data.candidates?.[0]?.content?.parts || []) {
        if (p.text) note += p.text + "\n";

        if (p.inlineData?.data && !image) {
          image = p.inlineData.data;
          mimeType = p.inlineData.mimeType || mimeType;
        }
      }

      if (!image) {
        return send(res, 502, {
          error: note.trim() || "Model chưa trả về ảnh. Hãy kiểm tra quyền model và hạn mức API."
        });
      }

      return send(res, 200, {
        image,
        mimeType,
        note: note.trim()
      });

    } catch (err) {
      console.error("Request error:", err.message);

      return send(res, err.status || 500, {
        error: err.message || "Có lỗi máy chủ."
      });
    }
  }

  // HIỂN THỊ WEBSITE
  let requested;

  try {
    requested = url.pathname === "/"
      ? "/index.html"
      : decodeURIComponent(url.pathname);
  } catch {
    return send(res, 400, "Bad Request", "text/plain; charset=utf-8");
  }

  const file = path.resolve(ROOT, "." + requested);

  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
    return send(res, 403, "Forbidden", "text/plain; charset=utf-8");
  }

  fs.readFile(file, (err, content) => {
    if (err)
      return send(res, 404, "Not found", "text/plain; charset=utf-8");

    const ext = path.extname(file).toLowerCase();

    const types = {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".png": "image/png",
      ".svg": "image/svg+xml",
      ".ico": "image/x-icon"
    };

    send(res, 200, content, types[ext] || "application/octet-stream");
  });
});

server.listen(PORT, () => {
  console.log(`ShadowGPT đang chạy tại cổng ${PORT}`);
});

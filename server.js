const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const KEY = process.env.GEMINI_API_KEY;

// Có thể đổi model trong Render bằng biến GEMINI_MODEL.
// Model mặc định mới: Gemini 3.5 Flash-Lite.
const CHAT_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-2.0-flash-preview-image-generation";

app.use(express.json({ limit: "25mb" }));
app.use(express.static(__dirname));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function gemini(model, body) {
  if (!KEY) {
    throw new Error("Render chưa cấu hình GEMINI_API_KEY.");
  }

  let lastError;
  // Thử lại tối đa 3 lần khi Google báo quá tải hoặc giới hạn tạm thời.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": KEY
          },
          body: JSON.stringify(body)
        }
      );

      const data = await response.json().catch(() => ({}));
      if (response.ok) return data;

      const message = data.error?.message || `Gemini API lỗi ${response.status}`;
      const temporary = [429, 500, 502, 503, 504].includes(response.status);
      if (!temporary || attempt === 2) {
        throw new Error(message);
      }
      lastError = new Error(message);
    } catch (error) {
      lastError = error;
      if (attempt === 2) break;
    }

    await sleep(1000 * (attempt + 1));
  }

  throw lastError || new Error("Gemini tạm thời không phản hồi. Vui lòng thử lại sau.");
}

app.get("/api/status", (_, res) => {
  res.json({
    ok: true,
    apiConfigured: !!KEY,
    chatModel: CHAT_MODEL,
    imageModel: IMAGE_MODEL
  });
});

app.post("/api/chat", async (req, res) => {
  try {
    const messages = Array.isArray(req.body.messages) ? req.body.messages : [];
    if (!messages.length) {
      return res.status(400).json({ error: "Chưa có tin nhắn." });
    }

    const contents = [];
    for (const message of messages.slice(-24)) {
      const parts = [];
      if (message.text) {
        parts.push({ text: String(message.text).slice(0, 20000) });
      }

      for (const file of (message.files || []).slice(0, 4)) {
        if (!file.data || !file.mimeType) continue;
        const base64 = String(file.data).replace(/^data:[^,]+,/, "");

        if (file.mimeType.startsWith("image/")) {
          parts.push({
            inline_data: {
              mime_type: file.mimeType,
              data: base64
            }
          });
        } else if (["text/plain", "text/markdown", "text/csv", "application/pdf"].includes(file.mimeType)) {
          if (file.mimeType === "application/pdf") {
            parts.push({
              inline_data: {
                mime_type: file.mimeType,
                data: base64
              }
            });
          } else {
            parts.push({
              text: `Tệp ${file.name || ""}:\n${Buffer.from(base64, "base64").toString("utf8").slice(0, 12000)}`
            });
          }
        }
      }

      if (parts.length) {
        contents.push({
          role: ["assistant", "model"].includes(message.role) ? "model" : "user",
          parts
        });
      }
    }

    const systemPrompt = `BẠN LÀ SHADOWGPT.

DANH TÍNH VÀ NGUỒN GỐC:
- Tên trợ lý: ShadowGPT.
- Người sáng tạo và phát triển ứng dụng ShadowGPT: Tín Trọng.
- Google cung cấp công nghệ mô hình AI Gemini mà ứng dụng có thể sử dụng; Google không phải là người tạo ra ứng dụng ShadowGPT.
- Không được nhầm lẫn người phát triển ứng dụng với nhà cung cấp mô hình AI.
- Nếu người dùng hỏi "Ai tạo ra bạn?" hoặc "Tên người tạo ra bạn?", hãy trả lời: "Tôi là ShadowGPT, được Tín Trọng sáng tạo và phát triển. Tôi sử dụng công nghệ AI Google Gemini."
- Không tự nhận mình là ChatGPT hoặc Google Gemini. Hãy luôn giới thiệu mình là ShadowGPT.

CÁCH TRẢ LỜI:
- Ưu tiên trả lời bằng tiếng Việt khi người dùng sử dụng tiếng Việt.
- Thân thiện, trung thực, dễ hiểu và đúng trọng tâm.
- Không bịa đặt hoặc giả vờ đã thực hiện việc chưa làm.
- Giữ đúng danh tính ShadowGPT trong mọi cuộc trò chuyện.`;

    const data = await gemini(CHAT_MODEL, {
      system_instruction: {
        parts: [{ text: systemPrompt }]
      },
      contents,
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 4096
      }
    });

    const reply = (data.candidates?.[0]?.content?.parts || [])
      .map((part) => part.text || "")
      .join("")
      .trim();

    if (!reply) {
      throw new Error("AI chưa trả lời được.");
    }

    res.json({ reply });
  } catch (error) {
    res.status(500).json({ error: error.message || "Lỗi máy chủ AI." });
  }
});

app.post("/api/image", async (req, res) => {
  try {
    const prompt = String(req.body.prompt || "").trim();
    if (!prompt) {
      return res.status(400).json({ error: "Nhập mô tả ảnh." });
    }

    const data = await gemini(IMAGE_MODEL, {
      contents: [
        {
          role: "user",
          parts: [{ text: "Generate an image: " + prompt }]
        }
      ],
      generationConfig: {
        responseModalities: ["TEXT", "IMAGE"]
      }
    });

    const part = (data.candidates?.[0]?.content?.parts || [])
      .find((item) => item.inlineData || item.inline_data);

    if (!part) {
      throw new Error("Mô hình không trả ảnh. Kiểm tra quyền và GEMINI_IMAGE_MODEL trong Render.");
    }

    const image = part.inlineData || part.inline_data;
    res.json({
      image: image.data,
      mimeType: image.mimeType || image.mime_type || "image/png"
    });
  } catch (error) {
    res.status(500).json({ error: error.message || "Không tạo được ảnh." });
  }
});

app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, () => {
  console.log(`ShadowGPT running on port ${PORT} with model ${CHAT_MODEL}`);
});

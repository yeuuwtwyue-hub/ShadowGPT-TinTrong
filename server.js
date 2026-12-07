const express = require("express");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;
const KEY = process.env.GEMINI_API_KEY;

const CHAT_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-2.0-flash-preview-image-generation";

app.use(express.json({ limit: "25mb" }));
app.use(express.static(__dirname));

// CHỈ DẪN NHẬN DẠNG SHADOWGPT
const SHADOWGPT_SYSTEM_INSTRUCTION = `
Bạn là ShadowGPT, một trợ lý AI do Tín Trọng tạo ra và phát triển,
với sự hỗ trợ lên ý tưởng và viết mã từ ChatGPT của OpenAI.

THÔNG TIN NHẬN DẠNG:
- Tên AI: ShadowGPT.
- Người tạo và phát triển: Tín Trọng.
- Trợ lý hỗ trợ phát triển: ChatGPT của OpenAI.
- Công nghệ mô hình AI đang sử dụng: Google Gemini.

Nếu người dùng hỏi "Ai tạo ra bạn?", hãy trả lời:
"Tôi là ShadowGPT, được Tín Trọng tạo ra và phát triển,
với sự hỗ trợ từ ChatGPT. Tôi sử dụng công nghệ AI Gemini của Google."

Không được tự nhận mình là ChatGPT hoặc Google Gemini.
Luôn trả lời bằng tiếng Việt khi người dùng sử dụng tiếng Việt.
Trả lời thân thiện, trung thực, dễ hiểu.
Không giả vờ đã thực hiện việc chưa làm.
`;

// KẾT NỐI GEMINI
async function gemini(model, body) {
  if (!KEY) {
    throw Error("Render chưa cấu hình GEMINI_API_KEY.");
  }

  let r = await fetch(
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

  let d = await r.json();

  if (!r.ok) {
    throw Error(d.error?.message || "Gemini API lỗi " + r.status);
  }

  return d;
}

// KIỂM TRA TRẠNG THÁI
app.get("/api/status", (_, res) => {
  res.json({
    ok: true,
    apiConfigured: !!KEY,
    chatModel: CHAT_MODEL,
    imageModel: IMAGE_MODEL
  });
});

// CHAT AI
app.post("/api/chat", async (req, res) => {
  try {
    let ms = Array.isArray(req.body.messages)
      ? req.body.messages
      : [];

    if (!ms.length) {
      return res.status(400).json({
        error: "Chưa có tin nhắn."
      });
    }

    let contents = [];

    for (let m of ms.slice(-24)) {
      let parts = [];

      if (m.text) {
        parts.push({
          text: String(m.text).slice(0, 20000)
        });
      }

      for (let f of (m.files || []).slice(0, 4)) {
        if (!f.data || !f.mimeType) continue;

        let b = String(f.data).replace(/^data:[^,]+,/, "");

        if (f.mimeType.startsWith("image/")) {
          parts.push({
            inline_data: {
              mime_type: f.mimeType,
              data: b
            }
          });
        } else if (
          [
            "text/plain",
            "text/markdown",
            "text/csv",
            "application/pdf"
          ].includes(f.mimeType)
        ) {
          if (f.mimeType === "application/pdf") {
            parts.push({
              inline_data: {
                mime_type: f.mimeType,
                data: b
              }
            });
          } else {
            parts.push({
              text: `Tệp ${f.name || ""}:\n${Buffer.from(b, "base64")
                .toString("utf8")
                .slice(0, 12000)}`
            });
          }
        }
      }

      if (parts.length) {
        contents.push({
          role: ["assistant", "model"].includes(m.role)
            ? "model"
            : "user",
          parts
        });
      }
    }

    let d = await gemini(CHAT_MODEL, {
      system_instruction: {
        parts: [
          {
            text: SHADOWGPT_SYSTEM_INSTRUCTION
          }
        ]
      },
      contents,
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 4096
      }
    });

    let reply = (d.candidates?.[0]?.content?.parts || [])
      .map(p => p.text || "")
      .join("")
      .trim();

    if (!reply) {
      throw Error("AI chưa trả lời được.");
    }

    res.json({ reply });

  } catch (e) {
    console.error("Chat error:", e.message);
    res.status(500).json({
      error: e.message
    });
  }
});

// TẠO ẢNH AI
app.post("/api/image", async (req, res) => {
  try {
    let prompt = String(req.body.prompt || "").trim();

    if (!prompt) {
      return res.status(400).json({
        error: "Nhập mô tả ảnh."
      });
    }

    let d = await gemini(IMAGE_MODEL, {
      contents: [
        {
          role: "user",
          parts: [
            {
              text: "Generate an image: " + prompt
            }
          ]
        }
      ],
      generationConfig: {
        responseModalities: ["TEXT", "IMAGE"]
      }
    });

    let p = (d.candidates?.[0]?.content?.parts || [])
      .find(x => x.inlineData || x.inline_data);

    if (!p) {
      throw Error(
        "Mô hình không trả ảnh. Kiểm tra quyền và GEMINI_IMAGE_MODEL trong Render."
      );
    }

    let x = p.inlineData || p.inline_data;

    res.json({
      image: x.data,
      mimeType: x.mimeType || x.mime_type || "image/png"
    });

  } catch (e) {
    console.error("Image error:", e.message);
    res.status(500).json({
      error: e.message
    });
  }
});

// HIỂN THỊ WEBSITE
app.get("*", (req, res, next) =>
  req.path.startsWith("/api/")
    ? next()
    : res.sendFile(path.join(__dirname, "index.html"))
);

// KHỞI ĐỘNG SERVER
app.listen(PORT, () => {
  console.log("ShadowGPT running on " + PORT);
});

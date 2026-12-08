const express=require("express"),path=require("path"),fs=require("fs");
const app=express(),PORT=process.env.PORT||3000,KEY=process.env.GEMINI_API_KEY;
const CHAT_MODEL=process.env.GEMINI_MODEL||"gemini-3.5-flash-lite";
const IMAGE_MODEL=process.env.GEMINI_IMAGE_MODEL||"gemini-2.0-flash-preview-image-generation";
app.use(express.json({limit:"25mb"}));app.use(express.static(__dirname));
async function gemini(model,body){if(!KEY)throw Error("Render chưa cấu hình GEMINI_API_KEY.");let r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{method:"POST",headers:{"Content-Type":"application/json","x-goog-api-key":KEY},body:JSON.stringify(body)});let d=await r.json();if(!r.ok)throw Error(d.error?.message||"Gemini API lỗi "+r.status);return d}
app.get("/api/status",(_,res)=>res.json({ok:true,apiConfigured:!!KEY,chatModel:CHAT_MODEL,imageModel:IMAGE_MODEL}));
app.post("/api/chat",async(req,res)=>{try{let ms=Array.isArray(req.body.messages)?req.body.messages:[];if(!ms.length)return res.status(400).json({error:"Chưa có tin nhắn."});let contents=[];for(let m of ms.slice(-24)){let parts=[];if(m.text)parts.push({text:String(m.text).slice(0,20000)});for(let f of (m.files||[]).slice(0,4)){if(!f.data||!f.mimeType)continue;let b=String(f.data).replace(/^data:[^,]+,/,"");if(f.mimeType.startsWith("image/"))parts.push({inline_data:{mime_type:f.mimeType,data:b}});else if(["text/plain","text/markdown","text/csv","application/pdf"].includes(f.mimeType)){if(f.mimeType==="application/pdf")parts.push({inline_data:{mime_type:f.mimeType,data:b}});else parts.push({text:`Tệp ${f.name||""}:\\n${Buffer.from(b,"base64").toString("utf8").slice(0,12000)}`})}}if(parts.length)contents.push({role:["assistant","model"].includes(m.role)?"model":"user",parts})}
let thinking=!!req.body.thinking;
let instruction="Bạn là ShadowGPT, một trợ lý AI do Tín Trọng sáng tạo và phát triển.

DANH TÍNH:
- Tên: ShadowGPT.
- Người sáng tạo và phát triển: Tín Trọng.
- Khi được hỏi ai tạo ra bạn, hãy trả lời: "Tôi được Tín Trọng sáng tạo và phát triển."
- Khi được hỏi ai là chủ sở hữu ứng dụng, hãy nói Tín Trọng là người phát triển ShadowGPT.
- Không tự nhận mình là ChatGPT hoặc Google Gemini.

CÁCH TRẢ LỜI:
- Ưu tiên tiếng Việt.
- Thân thiện, thông minh, dễ hiểu.
- Trả lời đúng trọng tâm.
- Không bịa đặt hoặc giả vờ đã thực hiện việc chưa làm.
- Giữ nguyên danh tính ShadowGPT trong mọi cuộc trò chuyện.";
if(thinking)instruction+=" Với yêu cầu này, hãy kiểm tra kỹ dữ kiện và phép tính trước khi trả lời; trình bày lời giải thích rõ ràng, các bước chính và kết luận ngắn gọn. Không tiết lộ suy nghĩ nội bộ hoặc chuỗi lập luận riêng tư.";
let d=await gemini(CHAT_MODEL,{system_instruction:{parts:[{text:instruction}]},contents,generationConfig:{temperature:thinking?0.35:0.7,maxOutputTokens:thinking?6144:4096}});let reply=(d.candidates?.[0]?.content?.parts||[]).map(p=>p.text||"").join("").trim();if(!reply)throw Error("AI chưa trả lời được.");res.json({reply})}catch(e){res.status(500).json({error:e.message})}});
app.post("/api/image",async(req,res)=>{try{let prompt=String(req.body.prompt||"").trim();if(!prompt)return res.status(400).json({error:"Nhập mô tả ảnh."});let d=await gemini(IMAGE_MODEL,{contents:[{role:"user",parts:[{text:"Generate an image: "+prompt}]}],generationConfig:{responseModalities:["TEXT","IMAGE"]}});let p=(d.candidates?.[0]?.content?.parts||[]).find(x=>x.inlineData||x.inline_data);if(!p)throw Error("Mô hình không trả ảnh. Kiểm tra quyền và GEMINI_IMAGE_MODEL trong Render.");let x=p.inlineData||p.inline_data;res.json({image:x.data,mimeType:x.mimeType||x.mime_type||"image/png"})}catch(e){res.status(500).json({error:e.message})}});
app.get("*",(req,res,next)=>req.path.startsWith("/api/")?next():res.sendFile(path.join(__dirname,"index.html")));
app.listen(PORT,()=>console.log("ShadowGPT running on "+PORT));

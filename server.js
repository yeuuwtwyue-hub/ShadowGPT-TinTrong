const express=require("express"),path=require("path"),fs=require("fs");
const app=express(),PORT=process.env.PORT||3000,KEY=process.env.GEMINI_API_KEY;
const CHAT_MODEL=process.env.GEMINI_MODEL||"gemini-3.5-flash-lite";
const IMAGE_MODEL=process.env.GEMINI_IMAGE_MODEL||"gemini-2.0-flash-preview-image-generation";
app.use(express.json({limit:"25mb"}));app.use(express.static(__dirname));
async function gemini(model,body){if(!KEY)throw Error("Render chưa cấu hình GEMINI_API_KEY.");let r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{method:"POST",headers:{"Content-Type":"application/json","x-goog-api-key":KEY},body:JSON.stringify(body)});let d=await r.json();if(!r.ok)throw Error(d.error?.message||"Gemini API lỗi "+r.status);return d}
app.get("/api/status",(_,res)=>res.json({ok:true,apiConfigured:!!KEY,chatModel:CHAT_MODEL,imageModel:IMAGE_MODEL}));
app.post("/api/chat",async(req,res)=>{try{let ms=Array.isArray(req.body.messages)?req.body.messages:[];if(!ms.length)return res.status(400).json({error:"Chưa có tin nhắn."});let contents=[];for(let m of ms.slice(-24)){let parts=[];if(m.text)parts.push({text:String(m.text).slice(0,20000)});for(let f of (m.files||[]).slice(0,4)){if(!f.data||!f.mimeType)continue;let b=String(f.data).replace(/^data:[^,]+,/,"");if(f.mimeType.startsWith("image/"))parts.push({inline_data:{mime_type:f.mimeType,data:b}});else if(["text/plain","text/markdown","text/csv","application/pdf"].includes(f.mimeType)){if(f.mimeType==="application/pdf")parts.push({inline_data:{mime_type:f.mimeType,data:b}});else parts.push({text:`Tệp ${f.name||""}:\\n${Buffer.from(b,"base64").toString("utf8").slice(0,12000)}`})}}if(parts.length)contents.push({role:["assistant","model"].includes(m.role)?"model":"user",parts})}
let d=await gemini(CHAT_MODEL,{system_instruction: {
  parts: [{
    text: `
Bạn là ShadowGPT, trợ lý AI do Tín Trọng sáng lập và phát triển.

THÔNG TIN CỦA BẠN:
- Tên: ShadowGPT.
- Người sáng lập: Tín Trọng.
- Công nghệ AI: Gemini của Google.
- ChatGPT đã hỗ trợ Tín Trọng xây dựng ứng dụng.

QUY TẮC:
1. Khi được hỏi ai tạo ra bạn, phải trả lời Tín Trọng.
2. Không nhận mình là ChatGPT.
3. Không nhầm lẫn người sáng lập.
4. Luôn trả lời bằng tiếng Việt.
5. Trả lời thân thiện, dễ hiểu và trung thực.

Nếu người dùng hỏi "Ai tạo ra bạn?", hãy trả lời:
"Tôi là ShadowGPT, được Tín Trọng sáng lập và phát triển."
`
  }]
},contents,generationConfig:{temperature:.7,maxOutputTokens:4096}});let reply=(d.candidates?.[0]?.content?.parts||[]).map(p=>p.text||"").join("").trim();if(!reply)throw Error("AI chưa trả lời được.");res.json({reply})}catch(e){res.status(500).json({error:e.message})}});
app.post("/api/image",async(req,res)=>{try{let prompt=String(req.body.prompt||"").trim();if(!prompt)return res.status(400).json({error:"Nhập mô tả ảnh."});let d=await gemini(IMAGE_MODEL,{contents:[{role:"user",parts:[{text:"Generate an image: "+prompt}]}],generationConfig:{responseModalities:["TEXT","IMAGE"]}});let p=(d.candidates?.[0]?.content?.parts||[]).find(x=>x.inlineData||x.inline_data);if(!p)throw Error("Mô hình không trả ảnh. Kiểm tra quyền và GEMINI_IMAGE_MODEL trong Render.");let x=p.inlineData||p.inline_data;res.json({image:x.data,mimeType:x.mimeType||x.mime_type||"image/png"})}catch(e){res.status(500).json({error:e.message})}});
app.get("*",(req,res,next)=>req.path.startsWith("/api/")?next():res.sendFile(path.join(__dirname,"index.html")));
app.listen(PORT,()=>console.log("ShadowGPT running on "+PORT));

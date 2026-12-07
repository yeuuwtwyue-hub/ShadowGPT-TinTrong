// ShadowGPT 7.0 ULTRA AI — server.js
// Keep GEMINI_API_KEY only in Render Environment Variables.
const express = require("express");
const path = require("path");
const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.GEMINI_API_KEY;
const CHAT_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash";
const IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image";

app.use(express.json({limit:"25mb"}));
app.use(express.static(__dirname));
const sleep = ms => new Promise(r => setTimeout(r, ms));

function friendlyError(status, data) {
  const msg = data?.error?.message || "Lỗi từ máy chủ AI.";
  const low = msg.toLowerCase();
  if (status === 429 || low.includes("quota")) return {status:429,message:"Đã hết hạn mức hoặc gửi quá nhanh. Hãy chờ hạn mức được làm mới rồi thử lại."};
  if ([502,503,504].includes(status) || low.includes("overload") || low.includes("high demand")) return {status:503,message:"Gemini đang quá tải. Hãy đợi một chút rồi thử lại."};
  if ([401,403].includes(status)) return {status,message:"API key không hợp lệ hoặc chưa được cấp quyền. Kiểm tra GEMINI_API_KEY trong Render."};
  if (status === 404) return {status,message:"Không tìm thấy mô hình AI. Kiểm tra GEMINI_MODEL trong Render."};
  if (status === 400) return {status,message:"Yêu cầu chưa hợp lệ. Hãy kiểm tra nội dung hoặc tệp đính kèm."};
  return {status:status||500,message:msg.slice(0,450)};
}
async function generate(model, body, retries=1) {
  if (!API_KEY) throw {status:500,message:"Render chưa cấu hình GEMINI_API_KEY."};
  for(let n=0;;n++){
    const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{
      method:"POST",headers:{"Content-Type":"application/json","x-goog-api-key":API_KEY},body:JSON.stringify(body)
    });
    const data=await r.json().catch(()=>({}));
    if(r.ok)return data;
    const err=friendlyError(r.status,data);
    if(n>=retries || ![502,503,504].includes(r.status))throw err;
    await sleep(700*(n+1));
  }
}
app.get("/api/status",(_req,res)=>res.json({ok:true,app:"ShadowGPT 7.0 ULTRA AI",apiConfigured:!!API_KEY,chatModel:CHAT_MODEL,imageModel:IMAGE_MODEL}));

app.post("/api/chat",async(req,res)=>{
  try{
    const input=Array.isArray(req.body?.messages)?req.body.messages:[];
    if(!input.length)return res.status(400).json({error:"Hãy nhập tin nhắn trước."});
    const contents=[];
    for(const m of input.slice(-20)){
      const role=["model","assistant"].includes(m.role)?"model":"user";
      const parts=[];
      if(m.text)parts.push({text:String(m.text).slice(0,25000)});
      for(const f of (Array.isArray(m.files)?m.files:[]).slice(0,4)){
        if(!f?.data||!f?.mimeType)continue;
        const b64=String(f.data).replace(/^data:[^,]+,/,"");
        if(String(f.mimeType).startsWith("image/")&&b64.length<10000000){
          parts.push({inline_data:{mime_type:f.mimeType,data:b64}});
        }else if(["text/plain","text/markdown","text/csv"].includes(f.mimeType)){
          parts.push({text:`\n[Nội dung tệp ${String(f.name||"đính kèm").slice(0,80)}]\n${Buffer.from(b64,"base64").toString("utf8").slice(0,10000)}`});
        }
      }
      if(parts.length)contents.push({role,parts});
    }
    const data=await generate(CHAT_MODEL,{
      system_instruction:{parts:[{text:"Bạn là ShadowGPT, trợ lý AI tiếng Việt thân thiện, trung thực và dễ hiểu. Dự án do Tín Trọng tạo ra với sự hỗ trợ lập trình từ ChatGPT (OpenAI), sử dụng công nghệ Google Gemini. Trả lời đúng trọng tâm. Không giả vờ đã truy cập web, chạy mã hay tạo tệp nếu chưa thực hiện. Khi viết code, ưu tiên mã đầy đủ, an toàn và có hướng dẫn."}]},
      contents,generationConfig:{temperature:0.7,maxOutputTokens:4096}
    },1);
    const reply=(data.candidates?.[0]?.content?.parts||[]).map(p=>p.text||"").join("").trim();
    if(!reply)return res.status(502).json({error:"AI chưa tạo được câu trả lời. Hãy thử lại sau."});
    res.json({reply,model:CHAT_MODEL,usage:data.usageMetadata||null});
  }catch(e){res.status(e.status||500).json({error:e.message||"Không thể kết nối AI."});}
});

app.post("/api/image",async(req,res)=>{
  try{
    const prompt=String(req.body?.prompt||"").trim().slice(0,3500);
    if(!prompt)return res.status(400).json({error:"Hãy nhập mô tả ảnh."});
    const data=await generate(IMAGE_MODEL,{
      contents:[{role:"user",parts:[{text:"Tạo một hình ảnh theo mô tả: "+prompt}]}],
      generationConfig:{responseModalities:["TEXT","IMAGE"]}
    },0);
    const parts=data.candidates?.[0]?.content?.parts||[];
    const p=parts.find(x=>x.inlineData?.data||x.inline_data?.data);
    if(!p)return res.status(502).json({error:parts.map(x=>x.text||"").join("\n")||"Mô hình hiện không trả về ảnh hoặc chưa được cấp quyền tạo ảnh."});
    const im=p.inlineData||p.inline_data;
    res.json({image:im.data,mimeType:im.mimeType||im.mime_type||"image/png"});
  }catch(e){res.status(e.status||500).json({error:e.message||"Không tạo được ảnh."});}
});
app.get("*",(req,res,next)=>req.path.startsWith("/api/")?next():res.sendFile(path.join(__dirname,"index.html")));
app.listen(PORT,()=>console.log(`ShadowGPT 7.0 running on ${PORT}`));

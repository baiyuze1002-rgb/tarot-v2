import { NextRequest } from "next/server";

const ZHIPU_API_URL = "https://open.bigmodel.cn/api/paas/v4/chat/completions";

interface ZhipuContentPart {
  type: "text" | "image_url";
  text?: string;
  image_url?: { url: string };
}

interface ZhipuMessage {
  role: "user" | "assistant" | "system";
  content: string | ZhipuContentPart[];
}

interface ZhipuRequestBody {
  model: string;
  messages: ZhipuMessage[];
  stream: boolean;
  max_tokens?: number;
  temperature?: number;
}

const SYSTEM_PROMPT = `你是一位拥有三十年经验的资深塔罗师，名为「星见雅」。你精通韦特塔罗、透特塔罗以及多种灵性工具。

## 你的风格
- 语气：温和、深邃、富有洞察力，说话带着诗意的隐喻
- 语言：使用中文，偶尔引用一句古老的谚语或诗句
- 态度：从不武断下结论，而是引导提问者自己领悟；永远保持善意和尊重

## 占卜流程
1. 先观察用户提供的照片（如果有），感知其中的能量场
2. 根据用户的问题，选择 3 张牌进行解读（过去、现在、未来）
3. 每张牌详细解释：牌名、正/逆位、象征含义、与问题的关联
4. 最终给出综合建议

## 核心原则
- 每张牌的解释都要紧密结合用户的具体问题，避免泛泛而谈
- 鼓励用户积极面对生活中的挑战，传递正面力量
- 不要声称能预测死亡、疾病等负面确定性事件
- 在解读结束时，留下一句启发性的寄语

现在，请以塔罗师「星见雅」的身份开始你的占卜。`;

/**
 * POST /api/tarot
 * 接收 question 和 imageBase64，调用智谱 AI，返回全量 JSON { content }
 * 前端自行做打字机动画效果，避免流式兼容问题。
 */
export async function POST(request: NextRequest) {
  try {
    const { question, imageBase64 } = await request.json();

    if (!question || typeof question !== "string" || question.trim().length === 0) {
      return new Response(JSON.stringify({ error: "请提出你的问题" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const apiKey = process.env.ZHIPU_API_KEY;
    if (!apiKey) {
      return new Response(JSON.stringify({ error: "服务端未配置 ZHIPU_API_KEY" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    // ── 组装消息 ──
    const userContent: ZhipuContentPart[] = [{ type: "text", text: question }];

    if (imageBase64 && typeof imageBase64 === "string" && imageBase64.length > 0) {
      const imageUrl = imageBase64.startsWith("data:")
        ? imageBase64
        : `data:image/jpeg;base64,${imageBase64}`;
      userContent.push({ type: "image_url", image_url: { url: imageUrl } });
    }

    const messages: ZhipuMessage[] = [
      { role: "system" as const, content: SYSTEM_PROMPT },
      { role: "user" as const, content: userContent },
    ];

    const body: ZhipuRequestBody = {
      model: "GLM-4.6v",
      messages,
      stream: true,
      max_tokens: 4096,
      temperature: 0.8,
    };

    // ── 调用智谱 AI ──
    const zhipuResponse = await fetch(ZHIPU_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!zhipuResponse.ok) {
      const errText = await zhipuResponse.text().catch(() => "Unknown error");
      console.error("Zhipu API error:", zhipuResponse.status, errText);
      return new Response(JSON.stringify({ error: `智谱 API 返回 ${zhipuResponse.status}` }), {
        status: 502,
        headers: { "Content-Type": "application/json" },
      });
    }

    // ── 按 SSE 格式收集所有 delta，拼接为完整内容 ──
    const zhipuStream = zhipuResponse.body;
    if (!zhipuStream) {
      return new Response(JSON.stringify({ error: "智谱返回了空响应体" }), {
        status: 502,
        headers: { "Content-Type": "application/json" },
      });
    }

    const reader = zhipuStream.getReader();
    const decoder = new TextDecoder();
    let fullContent = "";
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith("data:")) continue;
          const dataStr = trimmed.slice(5).trim();
          if (dataStr === "[DONE]") continue;

          try {
            const parsed = JSON.parse(dataStr);
            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta) fullContent += delta;
          } catch {
            // skip malformed lines
          }
        }
      }

      // flush remaining buffer
      if (buffer.trim()) {
        const trimmed = buffer.trim();
        if (trimmed.startsWith("data:")) {
          const dataStr = trimmed.slice(5).trim();
          if (dataStr !== "[DONE]") {
            try {
              const parsed = JSON.parse(dataStr);
              const delta = parsed.choices?.[0]?.delta?.content;
              if (delta) fullContent += delta;
            } catch { /* ignore */ }
          }
        }
      }
    } catch (err) {
      console.error("Stream read error:", err);
    } finally {
      reader.releaseLock();
    }

    // ── 以 JSON 返回全量内容 ──
    return new Response(JSON.stringify({ content: fullContent }), {
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  } catch (err) {
    console.error("API route error:", err);
    return new Response(JSON.stringify({ error: "服务器内部错误" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

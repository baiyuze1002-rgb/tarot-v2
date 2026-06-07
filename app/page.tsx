"use client";

import { useCallback, useRef, useState } from "react";

/* ================================================================
   工具函数：压缩图片并转为 Base64
   - 优先 Canvas 压缩（缩小尺寸 + 降低质量）
   - 如果失败（某些移动设备 Canvas 限制），回退到原始 Base64
   ================================================================ */
function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("文件读取失败"));
    reader.readAsDataURL(file);
  });
}

async function compressImage(file: File): Promise<string> {
  const maxWidth = 1024;
  const quality = 0.7;

  try {
    // 先读为 DataURL
    const dataUrl = await readFileAsBase64(file);

    // 用 Image 加载
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("图片加载失败"));
      img.src = dataUrl;
    });

    // Canvas 缩放
    const canvas = document.createElement("canvas");
    let { width, height } = img;

    if (width > maxWidth) {
      height = Math.round((height * maxWidth) / width);
      width = maxWidth;
    }
    if (height > maxWidth) {
      width = Math.round((width * maxWidth) / height);
      height = maxWidth;
    }

    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d");
    if (!ctx) return dataUrl; // fallback

    ctx.drawImage(img, 0, 0, width, height);
    const compressed = canvas.toDataURL("image/jpeg", quality);

    // 确保压缩后没变大才用（罕见情况 JPEG > PNG）
    if (compressed.length < dataUrl.length * 1.1) return compressed;
    return dataUrl;
  } catch (err) {
    console.warn("compressImage 失败，使用原始图片:", err);
    // 最终 fallback
    return readFileAsBase64(file);
  }
}

/* ================================================================
   星空装饰组件 — 使用确定性种子，保证 SSR/CSR 一致
   ================================================================ */
function Stars() {
  // 用 ref 缓存种子数组，每次渲染值都相同
  const seeds = useRef<{ w: number; h: number; l: number; t: number; o: number; d: number; delay: number }[]>([]);
  if (seeds.current.length === 0) {
    for (let i = 0; i < 30; i++) {
      // 固定伪随机，确保服务端与客户端一致
      const p = (i * 9973 + 7919) % 10000 / 10000;
      seeds.current.push({
        w: p * 3 + 1,
        h: (p * 7 + 3) % 1 * 3 + 1,
        l: (p * 13 + 5) % 1 * 100,
        t: (p * 17 + 11) % 1 * 100,
        o: p * 0.5 + 0.15,
        d: (p * 19 + 7) % 1 * 4 + 3,
        delay: (p * 23 + 13) % 1 * 5,
      });
    }
  }

  return (
    <div className="fixed inset-0 pointer-events-none overflow-hidden -z-10">
      {seeds.current.map((s, i) => (
        <span
          key={i}
          className="absolute rounded-full bg-white"
          style={{
            width: s.w + "px",
            height: s.h + "px",
            left: s.l + "%",
            top: s.t + "%",
            opacity: s.o,
            animation: `twinkle ${s.d}s ease-in-out infinite`,
            animationDelay: s.delay + "s",
          }}
        />
      ))}
    </div>
  );
}

/* ================================================================
   主页面
   ================================================================ */
export default function Home() {
  const [question, setQuestion] = useState("");
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageFileName, setImageFileName] = useState<string | null>(null);
  const [imageProcessing, setImageProcessing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [response, setResponse] = useState("");
  const [error, setError] = useState("");
  const [debugLog, setDebugLog] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileUploadRef = useRef<HTMLInputElement>(null);
  const responseRef = useRef<HTMLDivElement>(null);

  // typing 定时器引用，用于清理
  const typingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const addLog = useCallback((msg: string) => {
    setDebugLog(prev => [...prev.slice(-9), msg]);
  }, []);

  /* ── 图片上传 & 压缩 ── */
  const handleImageSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setError("");
    setImageFileName(file.name);

    // 先释放上一个预览 URL（避免内存泄漏）
    if (imagePreview) URL.revokeObjectURL(imagePreview);

    // 立即显示预览
    const previewUrl = URL.createObjectURL(file);
    setImagePreview(previewUrl);

    // 压缩 & Base64（后台进行）
    setImageProcessing(true);
    try {
      const base64 = await compressImage(file);
      setImageBase64(base64);
    } catch (err) {
      console.error("compressImage error:", err);
      setError("图片处理失败，请重试");
      setImageBase64(null);
    } finally {
      setImageProcessing(false);
    }

    // 清空 input value，允许用户重复选择同一文件
    e.target.value = "";
  }, [imagePreview]);

  /* ── 清除图片 ── */
  const clearImage = useCallback(() => {
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setImagePreview(null);
    setImageBase64(null);
    setImageFileName(null);
    setImageProcessing(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (fileUploadRef.current) fileUploadRef.current.value = "";
  }, [imagePreview]);

  /* ── 开始占卜 ── */
  const handleSubmit = useCallback(async () => {
    const trimmed = question.trim();
    if (!trimmed) {
      setError("请先输入你想要占卜的问题");
      return;
    }

    // 清理之前的打字机定时器
    if (typingTimerRef.current) {
      clearInterval(typingTimerRef.current);
      typingTimerRef.current = null;
    }

    addLog("开始占卜请求...");
    setLoading(true);
    setResponse("");
    setError("");

    try {
      addLog("正在连接服务器...");
      const res = await fetch("/api/tarot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: trimmed,
          imageBase64,
        }),
      });

      addLog(`服务器响应: ${res.status}`);

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `请求失败 (${res.status})`);
      }

      const data = await res.json();
      addLog(
        data.content
          ? `收到 ${data.content.length} 字符`
          : "警告：返回内容为空"
      );

      if (!data.content) {
        setError("占卜返回内容为空，请重试");
        setLoading(false);
        return;
      }

      // ── 打字机效果：逐字显示 ──
      addLog("开始打字机效果...");
      const fullText = data.content;
      let index = 0;

      typingTimerRef.current = setInterval(() => {
        index++;
        // 直接一次性设置 slice 比 += 更稳定
        setResponse(fullText.slice(0, index));

        if (responseRef.current) {
          responseRef.current.scrollTop = responseRef.current.scrollHeight;
        }

        if (index >= fullText.length) {
          if (typingTimerRef.current) {
            clearInterval(typingTimerRef.current);
            typingTimerRef.current = null;
          }
          setLoading(false);
          addLog("打字机完成");
        }
      }, 30);
    } catch (err) {
      console.error("handleSubmit error:", err);
      const msg = err instanceof Error ? err.message : "占卜失败，请重试";
      addLog(`错误: ${msg}`);
      setError(msg);
      setLoading(false);
    }
  }, [question, imageBase64, addLog]);

  /* ── 重置全部 ── */
  const handleReset = useCallback(() => {
    if (typingTimerRef.current) {
      clearInterval(typingTimerRef.current);
      typingTimerRef.current = null;
    }
    setQuestion("");
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setImagePreview(null);
    setImageBase64(null);
    setImageFileName(null);
    setImageProcessing(false);
    setResponse("");
    setError("");
    setDebugLog([]);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (fileUploadRef.current) fileUploadRef.current.value = "";
  }, [imagePreview]);

  return (
    <>
      <Stars />

      <main className="flex-1 flex flex-col items-center px-4 py-6 max-w-2xl mx-auto w-full min-h-dvh">
        {/* ── 标题区 ── */}
        <header className="text-center mb-6 mt-6">
          <div className="text-4xl mb-2">🔮</div>
          <h1 className="text-2xl font-bold tracking-widest text-[var(--gold)]">
            塔罗占卜
          </h1>
          <p className="text-sm text-[var(--text-muted)] mt-1 tracking-wide">
            上传照片 · 提出问题 · 聆听星语的指引
          </p>
        </header>

        {/* ── 输入区 ── */}
        <div className="w-full space-y-4 mb-6">
          {/* 问题输入框 */}
          <div className="relative">
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="请输入你想要占卜的问题…"
              rows={3}
              disabled={loading}
              className="w-full resize-none rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)]
                         text-[var(--text-primary)] placeholder-[var(--text-muted)]
                         px-4 py-3.5 text-sm leading-relaxed
                         focus:border-[var(--gold)]/40 focus:shadow-[var(--glow-gold)]
                         transition-all duration-300
                         disabled:opacity-50"
            />
          </div>

          {/* 图片上传 — 拍照 & 相册分成两个按钮，一左一右 */}
          <div className="flex items-stretch gap-3">
            {/* ── 拍照按钮 ── */}
            <label
              htmlFor="camera-input"
              className={`
                flex-1 flex items-center justify-center gap-2 px-3 py-3 rounded-xl cursor-pointer
                bg-[var(--bg-card)] border border-dashed border-[var(--border-subtle)]
                text-sm text-[var(--text-secondary)]
                hover:border-[var(--gold)]/40 hover:text-[var(--gold)]
                transition-all duration-300
                ${loading ? 'opacity-50 pointer-events-none' : ''}
              `}
            >
              <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.16a15.53 15.53 0 01-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0z" />
              </svg>
              <span>拍照</span>
            </label>
            <div className="relative w-0 h-0 overflow-hidden">
              <input
                id="camera-input"
                ref={fileInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleImageSelect}
                disabled={loading}
                className="absolute left-0 top-0 opacity-0 cursor-pointer text-[0]"
                tabIndex={-1}
              />
            </div>

            {/* ── 相册上传按钮 ── */}
            <label
              htmlFor="upload-input"
              className={`
                flex-1 flex items-center justify-center gap-2 px-3 py-3 rounded-xl cursor-pointer
                bg-[var(--bg-card)] border border-dashed border-[var(--border-subtle)]
                text-sm text-[var(--text-secondary)]
                hover:border-[var(--gold)]/40 hover:text-[var(--gold)]
                transition-all duration-300
                ${loading ? 'opacity-50 pointer-events-none' : ''}
              `}
            >
              <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
              </svg>
              <span>从相册选择</span>
            </label>
            <div className="relative w-0 h-0 overflow-hidden">
              <input
                id="upload-input"
                ref={fileUploadRef}
                type="file"
                accept="image/*"
                onChange={handleImageSelect}
                disabled={loading}
                className="absolute left-0 top-0 opacity-0 cursor-pointer text-[0]"
                tabIndex={-1}
              />
            </div>
          </div>

          {/* 图片预览 + 文件名 */}
          {imagePreview && (
            <div className="flex items-start gap-3 animate-fade-in-up">
              <div className="relative shrink-0 rounded-xl overflow-hidden border border-[var(--border-subtle)] group">
                <img
                  src={imagePreview}
                  alt="预览"
                  className="max-h-28 w-auto object-cover"
                />
                <button
                  type="button"
                  onClick={clearImage}
                  disabled={loading}
                  className="absolute top-1 right-1 w-5 h-5 flex items-center justify-center
                             rounded-full bg-black/60 text-white text-[10px]
                             hover:bg-black/80 transition-colors
                             disabled:opacity-50 cursor-pointer"
                >
                  ✕
                </button>
              </div>
              <div className="flex flex-col gap-1 pt-1">
                <span className="text-xs text-[var(--text-secondary)] truncate max-w-[180px]">
                  {imageFileName}
                </span>
                {imageProcessing ? (
                  <span className="text-[11px] text-[var(--text-muted)] flex items-center gap-1">
                    <span className="w-3 h-3 border border-[var(--gold)] border-t-transparent rounded-full animate-spin inline-block" />
                    正在处理图片…
                  </span>
                ) : (
                  <span className="text-[11px] text-green-500/70">✅ 图片已就绪</span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* ── 操作按钮 ── */}
        <div className="w-full flex gap-3 mb-6">
          <button
            type="button"
            onClick={handleSubmit}
            disabled={loading}
            className="flex-1 py-3 rounded-xl font-medium tracking-wider text-sm
                       bg-gradient-to-r from-[var(--gold-dark)] via-[var(--gold)] to-[var(--gold-dark)]
                       bg-[length:200%_100%] animate-[shimmer_3s_ease-in-out_infinite]
                       text-[var(--bg-deep)] shadow-lg shadow-[var(--gold)]/20
                       hover:shadow-[var(--gold)]/40 hover:brightness-110
                       transition-all duration-300
                       disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {loading ? (
              <span className="flex items-center justify-center gap-2">
                <span className="w-4 h-4 border-2 border-[var(--bg-deep)] border-t-transparent rounded-full animate-spin" />
                星灵解读中…
              </span>
            ) : (
              "✦ 开始占卜 ✦"
            )}
          </button>

          {/* 仅在已有结果时显示清除按钮 */}
          {(response || error) && (
            <button
              type="button"
              onClick={handleReset}
              className="px-4 py-3 rounded-xl text-sm text-[var(--text-muted)]
                         border border-[var(--border-subtle)]
                         hover:text-[var(--text-secondary)] hover:border-[var(--gold)]/30
                         transition-all duration-200 cursor-pointer"
            >
              重新开始
            </button>
          )}
        </div>

        {/* ── 错误提示 ── */}
        {error && (
          <div className="w-full mb-6 px-4 py-3 rounded-xl bg-red-950/30 border border-red-900/30 text-red-300 text-sm">
            {error}
          </div>
        )}

        {/* ── 占卜结果 ── */}
        {(loading || response) && (
          <div className="w-full mb-8 animate-fade-in-up">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-lg">📜</span>
              <span className="text-sm text-[var(--text-muted)] tracking-wider">
                星见雅的启示
              </span>
            </div>

            <div
              ref={responseRef}
              className="relative rounded-2xl bg-[var(--bg-card)]/80 backdrop-blur-sm
                         border border-[var(--border-subtle)] p-5
                         max-h-[60dvh] overflow-y-auto leading-relaxed text-sm whitespace-pre-wrap
                         [&::-webkit-scrollbar]:w-1.5
                         [&::-webkit-scrollbar-thumb]:rounded-full
                         [&::-webkit-scrollbar-thumb]:bg-[var(--border-subtle)]
                         [&::-webkit-scrollbar-track]:transparent"
            >
              <div className="absolute -top-3 -left-3 text-xl opacity-40">"</div>
              <div className="text-[var(--text-primary)]/90 leading-7">
                {response || "✨ 星灵正在解读你的能量…"}
                {loading && <span className="typing-cursor" />}
              </div>
              {!loading && response && (
                <div className="absolute -bottom-3 -right-3 text-xl opacity-40">"</div>
              )}
            </div>

            {!loading && response && (
              <p className="text-center text-xs text-[var(--text-muted)] mt-4 tracking-wide">
                以上内容由 AI 生成，仅供参考。真正的力量源于你内心的智慧。
              </p>
            )}
          </div>
        )}

        {/* ── 空白状态（不在加载时才显示） ── */}
        {!response && !loading && (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6 text-[var(--text-muted)]">
            <div className="text-5xl mb-4 opacity-30">☽</div>
            <p className="text-sm leading-6 max-w-xs">
              在下方提出你的问题，<br />
              也可以拍一张照片让塔罗师感知你的能量场。
            </p>
          </div>
        )}
      </main>

      {/* ── 调试面板（开发环境下显示，帮助定位问题） ── */}
      {debugLog.length > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-50 bg-black/90 border-t border-[var(--border-subtle)] p-3 max-h-32 overflow-y-auto text-xs font-mono leading-5">
          <div className="text-[var(--text-muted)] mb-1 text-[10px] tracking-wider">⚙ 调试日志</div>
          {debugLog.map((msg, i) => (
            <div key={i} className="text-green-400/80">{msg}</div>
          ))}
        </div>
      )}

    </>
  );
}

"use client";
import { useEffect, useRef, useState } from "react";
import { ethers } from "ethers";
import { useRouter } from "next/navigation";
import { CipherCanvasABI } from "@/abi/CipherCanvasABI";
import { CipherCanvasAddresses } from "@/abi/CipherCanvasAddresses";
import { createFhevmInstance } from "@/fhevm/internal/fhevm";
import Topbar from "@/components/Topbar";
import { uploadDataUrlToPinata } from "@/lib/ipfs";

export default function CreatePage() {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [provider, setProvider] = useState<ethers.BrowserProvider | null>(null);
  const [signer, setSigner] = useState<ethers.JsonRpcSigner | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [instance, setInstance] = useState<any>(null);
  const [address, setAddress] = useState<string>("");
  const [fhevmStatus, setFhevmStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [isDrawing, setIsDrawing] = useState(false);
  const [color, setColor] = useState("#ffb74d");
  const [brushSize, setBrushSize] = useState(8);
  const [title, setTitle] = useState("");
  const [minting, setMinting] = useState(false);

  useEffect(() => {
    const p = new ethers.BrowserProvider((window as any).ethereum);
    setProvider(p);
    p.getNetwork().then(n => setChainId(Number(n.chainId)));
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    ctx.fillStyle = "#0f2620"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  }, []);

  const connect = async () => {
    if (!provider) return;
    setFhevmStatus("loading");
    await provider.send("eth_requestAccounts", []);
    const s = await provider.getSigner();
    setSigner(s); setAddress(await s.getAddress());
    try { const inst = await createFhevmInstance({ provider: (window as any).ethereum }); setInstance(inst); setFhevmStatus("ready"); } catch { setFhevmStatus("error"); }
  };

  const start = (e: React.MouseEvent<HTMLCanvasElement>) => { setIsDrawing(true); draw(e); };
  const stop = () => setIsDrawing(false);
  const draw = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawing && e.type !== "mousedown") return;
    const canvas = canvasRef.current; if (!canvas) return;
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left; const y = e.clientY - rect.top;
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, brushSize, 0, Math.PI * 2); ctx.fill();
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current; if (!canvas) return;
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    ctx.fillStyle = "#0f2620"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  };

  const mintNFT = async () => {
    if (!signer || !canvasRef.current) return;
    setMinting(true);
    try {
      const canvas = canvasRef.current;
      const dataUrl = canvas.toDataURL("image/webp", 0.85);
      const jwt = process.env.NEXT_PUBLIC_PINATA_JWT || "";
      if (!jwt) {
        alert("需要配置 NEXT_PUBLIC_PINATA_JWT 才能上传到 IPFS，避免将大体积 data:URI 写入链上导致超出 gas。请在 frontend/.env.local 中设置后重启前端。");
        return;
      }
      let uri = "";
      const { uri: ipfsUri } = await uploadDataUrlToPinata(dataUrl, jwt);
      uri = ipfsUri;

      const target = chainId ? CipherCanvasAddresses[String(chainId) as keyof typeof CipherCanvasAddresses] : undefined;
      if (!target?.address) throw new Error("Contract not found on current network");
      const c = new ethers.Contract(target.address, CipherCanvasABI.abi, signer);
      const tx = await c.forgeCanvasNFT(uri, title || "Untitled");
      await tx.wait();
      router.push("/");
    } catch (e: any) { 
      console.error(e); 
      if (e.code === 'ACTION_REJECTED' || e.code === 4001) {
        alert("已取消交易");
      } else {
        alert("Mint 失败: " + (e.message || e));
      }
    } finally { setMinting(false); }
  };

  return (
    <>
      <Topbar address={address} onConnect={connect} fhevmStatus={fhevmStatus} chainId={chainId} />
      <main style={{ padding: 40, maxWidth: 1000, margin: "0 auto" }}>
        <h1 style={{ marginBottom: 32 }}>Create Your Canvas</h1>
        <div className="surface card" style={{ marginBottom: 24 }}>
          <h3 style={{ marginBottom: 16, color: "#ffd54f" }}>Drawing Area</h3>
          <canvas ref={canvasRef} width={900} height={600} onMouseDown={start} onMouseUp={stop} onMouseMove={draw} onMouseLeave={stop} style={{ width: "100%", height: "auto", marginBottom: 16 }} />
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
            {["#ffb74d", "#ff9800", "#4caf50", "#2196f3", "#9c27b0", "#f44336", "#ffffff"].map(c => (
              <button key={c} onClick={() => setColor(c)} style={{ width: 44, height: 44, borderRadius: "50%", background: c, border: color === c ? "4px solid #ffd54f" : "2px solid rgba(129, 199, 132, 0.3)", padding: 0, boxShadow: color === c ? "0 0 16px rgba(255, 213, 79, 0.6)" : "none" }} />
            ))}
          </div>
          <div style={{ marginBottom: 16 }}>
            <label style={{ display: "block", marginBottom: 8, color: "#81c784" }}>Brush Size: {brushSize}px</label>
            <input type="range" min="2" max="40" value={brushSize} onChange={(e) => setBrushSize(Number(e.target.value))} style={{ width: "100%", accentColor: "#ffb74d" }} />
          </div>
          <button onClick={clearCanvas} style={{ width: "100%", background: "transparent", border: "2px solid rgba(129, 199, 132, 0.4)", color: "#81c784", boxShadow: "none" }}>🗑 Clear Canvas</button>
        </div>
        <div className="surface card" style={{ marginBottom: 24 }}>
          <h3 style={{ marginBottom: 16, color: "#ffd54f" }}>Details</h3>
          <div style={{ marginBottom: 16 }}>
            <label style={{ display: "block", marginBottom: 8, color: "#81c784" }}>Title</label>
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="My Masterpiece" />
          </div>
          <div style={{ display: "flex", gap: 12 }}>
            <button onClick={mintNFT} disabled={!signer || minting} style={{ flex: 1, opacity: minting ? 0.7 : 1 }}>
              {minting ? "⏳ Minting..." : "🚀 Mint Canvas"}
            </button>
            <button onClick={() => router.push("/")} disabled={minting} style={{ background: "transparent", border: "2px solid rgba(129, 199, 132, 0.4)", color: "#81c784", boxShadow: "none" }}>← Back</button>
          </div>
        </div>
      </main>
    </>
  );
}

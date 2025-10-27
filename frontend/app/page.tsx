"use client";
import { useEffect, useMemo, useState } from "react";
import { ethers } from "ethers";
import { CipherCanvasABI } from "@/abi/CipherCanvasABI";
import { CipherCanvasAddresses } from "@/abi/CipherCanvasAddresses";
import { createFhevmInstance } from "@/fhevm/internal/fhevm";
import { resolveUriToHttp } from "@/lib/ipfs";
import Topbar from "@/components/Topbar";

type CanvasItem = { tokenId: number; uri: string; author: string; owner: string; applauseHandle: string };
type EmoteDecrypted = { applause?: number; flame?: number; thumb?: number; confetti?: number };
enum EmoteKind { Applause = 0, Flame = 1, Thumb = 2, Confetti = 3 }

export default function Home() {
  const [provider, setProvider] = useState<ethers.BrowserProvider | null>(null);
  const [signer, setSigner] = useState<ethers.JsonRpcSigner | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [instance, setInstance] = useState<any>(null);
  const [address, setAddress] = useState<string>("");
  const [fhevmStatus, setFhevmStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [items, setItems] = useState<CanvasItem[]>([]);
  const [selected, setSelected] = useState<CanvasItem | null>(null);
  const [emotes, setEmotes] = useState<Record<number, EmoteDecrypted>>({});
  const [loading, setLoading] = useState(false);
  const [tipValue, setTipValue] = useState<string>("0.001");
  const [noteInput, setNoteInput] = useState<string>("");
  const [notes, setNotes] = useState<Record<number, { author: string; uri: string; encrypted: boolean; ts: number }[]>>({});
  const [emoteLoading, setEmoteLoading] = useState<Record<string, boolean>>({});
  const [decryptLoading, setDecryptLoading] = useState<number | null>(null);
  const [tipLoading, setTipLoading] = useState<boolean>(false);
  const [noteLoading, setNoteLoading] = useState<boolean>(false);
  const [successStates, setSuccessStates] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const p = new ethers.BrowserProvider((window as any).ethereum);
    setProvider(p);
    p.getNetwork().then(n => setChainId(Number(n.chainId)));
  }, []);

  const target = useMemo(() => {
    if (!chainId) return undefined;
    return CipherCanvasAddresses[String(chainId) as keyof typeof CipherCanvasAddresses];
  }, [chainId]);
  const isDeployed = !!target?.address && target.address !== ethers.ZeroAddress;

  const connect = async () => {
    if (!provider) return;
    setFhevmStatus("loading");
    try {
      const currentChainHex = await (window as any).ethereum.request({ method: "eth_chainId" });
      const currentChain = parseInt(currentChainHex, 16);
      if (currentChain !== 31337) {
        try {
          await (window as any).ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x7A69" }] });
        } catch (switchError: any) {
          if (switchError?.code === 4902) {
            await (window as any).ethereum.request({ method: "wallet_addEthereumChain", params: [{ chainId: "0x7A69", chainName: "Localhost 8545", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: ["http://127.0.0.1:8545"] }] });
            await (window as any).ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x7A69" }] });
          }
        }
      }
    } catch {}
    await provider.send("eth_requestAccounts", []);
    const s = await provider.getSigner();
    setSigner(s);
    setAddress(await s.getAddress());
    try {
      const inst = await createFhevmInstance({ provider: (window as any).ethereum });
      setInstance(inst);
      setFhevmStatus("ready");
      const n = await provider.getNetwork();
      setChainId(Number(n.chainId));
    } catch (e) { console.error(e); setFhevmStatus("error"); }
  };

  const loadAll = async () => {
    if (!provider || !target?.address || !isDeployed) return;
    setLoading(true);
    try {
      const code = await provider.send("eth_getCode", [target.address, "latest"]);
      if (!code || code === "0x") { setItems([]); return; }
      const c = new ethers.Contract(target.address, CipherCanvasABI.abi, provider);
      const total = await c.totalMinted();
      const list: CanvasItem[] = [];
      for (let i = 1; i <= Number(total); i++) {
        try {
          const [uri, owner, author] = await c.canvasInfo(i);
          const applauseHandle = await c.getEncryptedApplause(i);
          list.push({ tokenId: i, uri, author, owner, applauseHandle });
        } catch {}
      }
      setItems(list);
      if (list.length > 0 && !selected) setSelected(list[0]);
    } catch (e) { console.error(e); } finally { setLoading(false); }
  };

  const doEmote = async (tokenId: number, kind: EmoteKind) => {
    if (!signer || !target?.address || !instance) return;
    const key = `emote-${tokenId}-${kind}`;
    setEmoteLoading(prev => ({ ...prev, [key]: true }));
    try {
      const c = new ethers.Contract(target.address, CipherCanvasABI.abi, signer);
      const input = instance.createEncryptedInput(target.address, await signer.getAddress());
      input.add32(1);
      const enc = await input.encrypt();
      const tx = await c.emote(enc.handles[0], enc.inputProof, tokenId, kind);
      await tx.wait();
      setSuccessStates(prev => ({ ...prev, [key]: true }));
      setTimeout(() => setSuccessStates(prev => ({ ...prev, [key]: false })), 2000);
    } catch (e) { console.error(e); }
    finally { setEmoteLoading(prev => ({ ...prev, [key]: false })); }
  };

  const decryptAllEmotes = async (tokenId: number) => {
    if (!instance || !target?.address || !provider) return;
    setDecryptLoading(tokenId);
    try {
      const c = new ethers.Contract(target.address, CipherCanvasABI.abi, provider);
      const arr: string[] = await c.pullEncryptedEmotes(tokenId);
      if (typeof instance.userDecrypt === "function" && signer) {
        const userAddress = await signer.getAddress();
        const { publicKey, privateKey } = instance.generateKeypair ? instance.generateKeypair() : { publicKey: undefined, privateKey: undefined };
        const startTimestamp = Math.floor(Date.now() / 1000);
        const durationDays = 365;
        const eip712 = instance.createEIP712(publicKey, [target.address], startTimestamp, durationDays);
        const signature = await signer.signTypedData(eip712.domain, { UserDecryptRequestVerification: eip712.types.UserDecryptRequestVerification }, eip712.message);
        const inputs = arr.map((h) => ({ handle: h, contractAddress: target.address }));
        const res = await instance.userDecrypt(inputs, privateKey, publicKey, signature, [target.address], userAddress, startTimestamp, durationDays);
        const vals = arr.map(h => Number(res[h]));
        setEmotes(prev => ({ ...prev, [tokenId]: { applause: vals[0], flame: vals[1], thumb: vals[2], confetti: vals[3] } }));
        setSuccessStates(prev => ({ ...prev, [`decrypt-${tokenId}`]: true }));
        setTimeout(() => setSuccessStates(prev => ({ ...prev, [`decrypt-${tokenId}`]: false })), 2000);
      }
    } catch (e) { console.error(e); }
    finally { setDecryptLoading(null); }
  };

  const tip = async (tokenId: number) => {
    if (!signer || !target?.address) return;
    setTipLoading(true);
    try {
      const c = new ethers.Contract(target.address, CipherCanvasABI.abi, signer);
      const value = ethers.parseEther(tipValue || "0.001");
      const tx = await c.patron(tokenId, { value });
      await tx.wait();
      setSuccessStates(prev => ({ ...prev, tip: true }));
      setTimeout(() => setSuccessStates(prev => ({ ...prev, tip: false })), 2000);
    } catch (e) { console.error(e); }
    finally { setTipLoading(false); }
  };

  const addNote = async (tokenId: number, text: string) => {
    if (!signer || !target?.address) return;
    setNoteLoading(true);
    try {
      const dataUri = `data:text/plain;base64,${btoa(unescape(encodeURIComponent(text)))}`;
      const c = new ethers.Contract(target.address, CipherCanvasABI.abi, signer);
      const tx = await c.appendNote(tokenId, dataUri, false);
      await tx.wait();
      await loadNotes(tokenId);
      setNoteInput("");
      setSuccessStates(prev => ({ ...prev, note: true }));
      setTimeout(() => setSuccessStates(prev => ({ ...prev, note: false })), 2000);
    } catch (e) { console.error(e); }
    finally { setNoteLoading(false); }
  };

  const loadNotes = async (tokenId: number) => {
    if (!provider || !target?.address) return;
    const c = new ethers.Contract(target.address, CipherCanvasABI.abi, provider);
    const count: bigint = await c.notesCount(tokenId);
    const arr: { author: string; uri: string; encrypted: boolean; ts: number }[] = [];
    for (let i = 0; i < Number(count); i++) {
      const [author, uri, encrypted, ts] = await c.noteAt(tokenId, i);
      arr.push({ author, uri, encrypted, ts: Number(ts) });
    }
    setNotes(prev => ({ ...prev, [tokenId]: arr }));
  };

  useEffect(() => { if (provider && isDeployed) loadAll(); }, [provider, isDeployed]);

  return (
    <>
      <Topbar address={address} onConnect={connect} fhevmStatus={fhevmStatus} chainId={chainId} />
      <div style={{ display: "flex", height: "calc(100vh - 80px)" }}>
        <div style={{ width: 380, borderRight: "1px solid rgba(129, 199, 132, 0.15)", overflowY: "auto", padding: 20, background: "rgba(15, 38, 32, 0.5)" }}>
          <h2 style={{ marginBottom: 16, fontSize: "1.2rem", color: "#ffd54f" }}>Gallery</h2>
          {loading && <div className="badge">Loading...</div>}
          {!loading && !isDeployed && <div className="badge">Contract not deployed</div>}
          {items.map(item => (
            <div key={item.tokenId} onClick={() => { setSelected(item); loadNotes(item.tokenId); }} style={{ marginBottom: 12, padding: 16, borderRadius: 16, background: selected?.tokenId === item.tokenId ? "rgba(255, 183, 77, 0.15)" : "rgba(26, 58, 46, 0.6)", border: selected?.tokenId === item.tokenId ? "2px solid #ffb74d" : "1px solid rgba(129, 199, 132, 0.2)", cursor: "pointer", transition: "all 0.2s" }}>
              <div style={{ width: "100%", height: 120, borderRadius: 12, overflow: "hidden", marginBottom: 10, background: "#0f2620" }}>
                {item.uri ? <img src={resolveUriToHttp(item.uri)} alt={`Canvas ${item.tokenId}`} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "#555" }}>No Image</div>}
              </div>
              <div style={{ fontWeight: 600, marginBottom: 4, color: "#ffd54f" }}>Canvas #{item.tokenId}</div>
              <div style={{ fontSize: 12, color: "#81c784" }}>by {item.author.slice(0, 6)}...{item.author.slice(-4)}</div>
            </div>
          ))}
        </div>
        <div style={{ flex: 1, overflowY: "auto", padding: 40 }}>
          {selected ? (
            <div>
              <h1 style={{ marginBottom: 24 }}>Canvas #{selected.tokenId}</h1>
              <div style={{ width: "100%", maxWidth: 700, height: 500, borderRadius: 20, overflow: "hidden", marginBottom: 32, background: "#0f2620", display: "flex", alignItems: "center", justifyContent: "center" }}>
                {selected.uri ? <img src={resolveUriToHttp(selected.uri)} alt={`Canvas ${selected.tokenId}`} style={{ width: "100%", height: "100%", objectFit: "contain" }} /> : <div style={{ color: "#555" }}>No Image</div>}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24, marginBottom: 24 }}>
                <div className="surface card">
                  <h3 style={{ marginBottom: 12, color: "#ffd54f" }}>Emotes</h3>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
                    <button onClick={() => doEmote(selected.tokenId, EmoteKind.Applause)} disabled={emoteLoading[`emote-${selected.tokenId}-${EmoteKind.Applause}`]} style={{ padding: "8px 16px", fontSize: "1.2rem", background: successStates[`emote-${selected.tokenId}-${EmoteKind.Applause}`] ? "linear-gradient(135deg, #4caf50, #45a049)" : undefined }}>
                      {emoteLoading[`emote-${selected.tokenId}-${EmoteKind.Applause}`] ? "⏳" : successStates[`emote-${selected.tokenId}-${EmoteKind.Applause}`] ? "✓" : "👏"}
                    </button>
                    <button onClick={() => doEmote(selected.tokenId, EmoteKind.Flame)} disabled={emoteLoading[`emote-${selected.tokenId}-${EmoteKind.Flame}`]} style={{ padding: "8px 16px", fontSize: "1.2rem", background: successStates[`emote-${selected.tokenId}-${EmoteKind.Flame}`] ? "linear-gradient(135deg, #4caf50, #45a049)" : undefined }}>
                      {emoteLoading[`emote-${selected.tokenId}-${EmoteKind.Flame}`] ? "⏳" : successStates[`emote-${selected.tokenId}-${EmoteKind.Flame}`] ? "✓" : "🔥"}
                    </button>
                    <button onClick={() => doEmote(selected.tokenId, EmoteKind.Thumb)} disabled={emoteLoading[`emote-${selected.tokenId}-${EmoteKind.Thumb}`]} style={{ padding: "8px 16px", fontSize: "1.2rem", background: successStates[`emote-${selected.tokenId}-${EmoteKind.Thumb}`] ? "linear-gradient(135deg, #4caf50, #45a049)" : undefined }}>
                      {emoteLoading[`emote-${selected.tokenId}-${EmoteKind.Thumb}`] ? "⏳" : successStates[`emote-${selected.tokenId}-${EmoteKind.Thumb}`] ? "✓" : "👍"}
                    </button>
                    <button onClick={() => doEmote(selected.tokenId, EmoteKind.Confetti)} disabled={emoteLoading[`emote-${selected.tokenId}-${EmoteKind.Confetti}`]} style={{ padding: "8px 16px", fontSize: "1.2rem", background: successStates[`emote-${selected.tokenId}-${EmoteKind.Confetti}`] ? "linear-gradient(135deg, #4caf50, #45a049)" : undefined }}>
                      {emoteLoading[`emote-${selected.tokenId}-${EmoteKind.Confetti}`] ? "⏳" : successStates[`emote-${selected.tokenId}-${EmoteKind.Confetti}`] ? "✓" : "🎉"}
                    </button>
                    <button onClick={() => decryptAllEmotes(selected.tokenId)} disabled={decryptLoading === selected.tokenId} style={{ fontSize: "0.9rem", background: successStates[`decrypt-${selected.tokenId}`] ? "linear-gradient(135deg, #4caf50, #45a049)" : undefined }}>
                      {decryptLoading === selected.tokenId ? "⏳ 解密中..." : successStates[`decrypt-${selected.tokenId}`] ? "✓ 完成" : "🔓 Decrypt"}
                    </button>
                  </div>
                  <div style={{ color: "#c8e6c9", fontSize: 14 }}>{emotes[selected.tokenId]?.applause ?? "?"} 👏 · {emotes[selected.tokenId]?.flame ?? "?"} 🔥 · {emotes[selected.tokenId]?.thumb ?? "?"} 👍 · {emotes[selected.tokenId]?.confetti ?? "?"} 🎉</div>
                </div>
                <div className="surface card">
                  <h3 style={{ marginBottom: 12, color: "#ffd54f" }}>Support Artist</h3>
                  <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                    <input type="text" value={tipValue} onChange={(e) => setTipValue(e.target.value)} placeholder="0.001" style={{ flex: 1 }} />
                    <button onClick={() => tip(selected.tokenId)} disabled={tipLoading} style={{ background: successStates.tip ? "linear-gradient(135deg, #4caf50, #45a049)" : undefined }}>
                      {tipLoading ? "⏳" : successStates.tip ? "✓" : "💸 Send"}
                    </button>
                  </div>
                  <div style={{ fontSize: 12, color: "#81c784" }}>Amount in ETH</div>
                </div>
              </div>
              <div className="surface card">
                <h3 style={{ marginBottom: 12, color: "#ffd54f" }}>Notes</h3>
                <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
                  <input type="text" value={noteInput} onChange={(e) => setNoteInput(e.target.value)} placeholder="Leave a note..." style={{ flex: 1 }} />
                  <button onClick={() => addNote(selected.tokenId, noteInput)} disabled={!noteInput.trim() || noteLoading} style={{ background: successStates.note ? "linear-gradient(135deg, #4caf50, #45a049)" : undefined }}>
                    {noteLoading ? "⏳" : successStates.note ? "✓" : "Post"}
                  </button>
                </div>
                <div style={{ display: "grid", gap: 12 }}>
                  {(notes[selected.tokenId] ?? []).map((n, idx) => (
                    <div key={idx} style={{ padding: 16, background: "rgba(15, 38, 32, 0.8)", borderRadius: 12, border: "1px solid rgba(129, 199, 132, 0.15)" }}>
                      <div style={{ fontSize: 12, color: "#81c784", marginBottom: 8 }}>{n.author.slice(0, 6)}...{n.author.slice(-4)} · {new Date(n.ts * 1000).toLocaleString()}</div>
                      <div style={{ wordBreak: "break-all", color: "#e8f5e9" }}>{n.uri.startsWith("data:") ? decodeURIComponent(escape(atob(n.uri.split(",")[1]))) : n.uri}</div>
                      {n.encrypted && <div style={{ fontSize: 12, color: "#ffb74d", marginTop: 6 }}>Encrypted</div>}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div style={{ textAlign: "center", paddingTop: 100, color: "#81c784" }}>
              <div style={{ fontSize: "3rem", marginBottom: 16 }}>🖼</div>
              <h2>Select a canvas from the gallery</h2>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

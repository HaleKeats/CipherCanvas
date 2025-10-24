"use client";
import { useRouter, usePathname } from "next/navigation";

export default function Topbar({
  address,
  onConnect,
  fhevmStatus,
  chainId,
}: {
  address: string;
  onConnect: () => void;
  fhevmStatus: "idle" | "loading" | "ready" | "error";
  chainId: number | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const chainName = chainId === 31337 ? "Localhost" : chainId === 11155111 ? "Sepolia" : chainId ? `Chain ${chainId}` : "Unknown";

  return (
    <div className="topbar">
      <div style={{ display: "flex", alignItems: "center", gap: 32 }}>
        <div className="logo">
          <div className="logo-icon">🖼</div>
          <span>CipherCanvas</span>
        </div>
        <div className="nav-links">
          <button onClick={() => router.push("/")} style={{ borderColor: pathname === "/" ? "#ffb74d" : undefined, color: pathname === "/" ? "#ffd54f" : undefined }}>Gallery</button>
          <button onClick={() => router.push("/create")} style={{ borderColor: pathname === "/create" ? "#ffb74d" : undefined, color: pathname === "/create" ? "#ffd54f" : undefined }}>Create</button>
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
        <div className="status-pill">{chainName}</div>
        <div className="status-pill">FHEVM: {fhevmStatus.toUpperCase()}</div>
        {address ? (
          <div className="badge" style={{ fontFamily: "monospace" }}>{address.slice(0, 6)}...{address.slice(-4)}</div>
        ) : (
          <button onClick={onConnect}>Connect Wallet</button>
        )}
      </div>
    </div>
  );
}

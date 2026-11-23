"use client"

import { useEffect, useState } from "react"
import { ArrowLeft, MapPin, Wifi, Power, Clock, Loader2, Copy, ExternalLink, KeyRound, Pause } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { formatMinutes, type SessionSegment } from "@/lib/mock-data"
import { hotspotCredentials } from "@/lib/hotspot"
import {
  formatHms, isSegmentRunning, isUsageMetered, segmentRemainingSeconds, segmentTotalSeconds, segmentUsedSeconds,
} from "@/lib/session-time"

function CredentialRow({ label, value }: { label: string; value: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(`${label} copié`)
    } catch {
      toast.error("Copie impossible, saisissez-le manuellement")
    }
  }
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-muted px-3 py-2">
      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className="font-mono text-sm font-semibold text-foreground break-all select-all">{value}</p>
      </div>
      <button
        type="button"
        onClick={copy}
        className="w-9 h-9 shrink-0 rounded-full flex items-center justify-center hover:bg-background transition-colors"
        aria-label={`Copier ${label.toLowerCase()}`}
      >
        <Copy className="w-4 h-4 text-muted-foreground" />
      </button>
    </div>
  )
}

interface UsageScreenProps {
  activeSegment: SessionSegment | null
  remainingMinutes: number
  /** Legacy prop, unused: time is derived from the segment itself. */
  sessionTimer?: number
  onBack: () => void
  onDisconnect: (segmentId: string) => void
}

export function UsageScreen({
  activeSegment,
  remainingMinutes,
  onBack,
  onDisconnect,
}: UsageScreenProps) {
  const [disconnecting, setDisconnecting] = useState(false)

  // Re-render every second; the remaining time itself is derived from the
  // segment (router-measured usage, or scheduled_end for legacy sessions).
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (!activeSegment) return
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [activeSegment])

  if (!activeSegment) {
    return (
      <div className="h-dvh bg-background flex flex-col pt-[env(safe-area-inset-top)]">
        <header className="flex items-center h-14 px-2 shrink-0 border-b border-border bg-card">
          <button
            type="button"
            onClick={onBack}
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-muted transition-colors"
            aria-label="Retour"
          >
            <ArrowLeft className="w-5 h-5 text-foreground" />
          </button>
          <h1 className="ml-2 text-lg font-semibold">Session active</h1>
        </header>
        <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
          <img src="/nowifi.png" alt="" className="w-24 h-24 object-contain mb-4 opacity-80" />
          <p className="text-sm text-muted-foreground">Aucune session active.</p>
        </div>
      </div>
    )
  }

  const metered = isUsageMetered(activeSegment)
  const running = isSegmentRunning(activeSegment)
  const remainingSec = segmentRemainingSeconds(activeSegment, nowMs)
  const totalSec = segmentTotalSeconds(activeSegment) || remainingMinutes * 60 || 1
  const usedSec = segmentUsedSeconds(activeSegment, nowMs)
  const progress = Math.min(100, Math.max(0, (usedSec / totalSec) * 100))

  const credentials = hotspotCredentials(activeSegment.network_username, activeSegment.network_status)

  const handleDisconnect = async () => {
    setDisconnecting(true)
    await Promise.resolve(onDisconnect(activeSegment.id))
    setDisconnecting(false)
    // A paused metered session stays on this screen (credentials to resume).
    if (!metered) onBack()
  }

  return (
    <div className="h-dvh bg-background flex flex-col pt-[env(safe-area-inset-top)]">
      <header className="flex items-center h-14 px-2 shrink-0 border-b border-border bg-card">
        <button
          type="button"
          onClick={onBack}
          className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-muted transition-colors"
          aria-label="Retour"
        >
          <ArrowLeft className="w-5 h-5 text-foreground" />
        </button>
        <h1 className="ml-2 text-lg font-semibold">{running ? "Session active" : "Session en pause"}</h1>
      </header>

      <div className="flex-1 overflow-y-auto px-5 py-6 flex flex-col">
        {/* Big circular countdown */}
        <div className="relative w-64 h-64 mx-auto mb-6">
          <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
            <circle cx="50" cy="50" r="44" fill="none" stroke="hsl(var(--border, 0 0% 90%))" strokeWidth="6" />
            <circle
              cx="50"
              cy="50"
              r="44"
              fill="none"
              stroke="#E42320"
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={`${2 * Math.PI * 44}`}
              strokeDashoffset={`${(2 * Math.PI * 44) * (progress / 100)}`}
              className="transition-all duration-1000"
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <div className={cn(
              "w-12 h-12 rounded-full flex items-center justify-center mb-2",
              running ? "bg-[#22C55E]/15" : "bg-muted",
            )}>
              {running ? <Wifi className="w-6 h-6 text-[#22C55E]" /> : <Pause className="w-6 h-6 text-muted-foreground" />}
            </div>
            <p className="text-xs uppercase tracking-wide text-muted-foreground">
              {running ? "Temps restant" : "En pause"}
            </p>
            <p className="text-3xl font-bold text-foreground tabular-nums mt-1">{formatHms(remainingSec)}</p>
            <p className="text-xs text-muted-foreground mt-1">
              <Clock className="w-3 h-3 inline mr-1" />
              {formatMinutes(Math.floor(usedSec / 60))} utilisé{usedSec >= 120 ? "es" : ""}
            </p>
          </div>
        </div>

        {/* AP info card */}
        <div className="bg-card border border-border rounded-2xl p-4 mb-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
              <MapPin className="w-5 h-5 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">K-Zone</p>
              <p className="text-base font-semibold text-foreground truncate">{activeSegment.ap_name || "K-Zone"}</p>
              {activeSegment.provider_name && (
                <p className="text-xs text-muted-foreground truncate">{activeSegment.provider_name}</p>
              )}
            </div>
            {running ? (
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#22C55E] shrink-0 pt-1">
                <span className="w-1.5 h-1.5 rounded-full bg-[#22C55E] animate-pulse" />
                En cours
              </span>
            ) : (
              <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground shrink-0 pt-1">
                <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground" />
                En pause
              </span>
            )}
          </div>
        </div>

        {metered && (
          <p className={cn(
            "text-xs rounded-xl px-3 py-2 mb-4",
            running ? "bg-[#22C55E]/10 text-[#15803D]" : "bg-muted text-muted-foreground",
          )}>
            {running
              ? "Vous êtes connecté : le temps s’écoule. Il s’arrête dès que vous quittez le Wi-Fi ou après 5 minutes sans utilisation."
              : "Le temps ne s’écoule que lorsque vous êtes connecté au Wi-Fi. Connectez-vous ci-dessous pour reprendre (mise à jour sous 30 secondes)."}
          </p>
        )}

        {/* Wi-Fi access: captive portal credentials for this session */}
        <div className="bg-card border border-border rounded-2xl p-4 mb-4">
          <div className="flex items-center gap-2 mb-3">
            <KeyRound className="w-4 h-4 text-primary" />
            <p className="text-sm font-semibold text-foreground">Accès Wi-Fi</p>
          </div>
          {credentials ? (
            <>
              <ol className="text-xs text-muted-foreground space-y-1 mb-3 list-decimal list-inside">
                <li>Connectez-vous au réseau Wi-Fi {activeSegment.ap_ssid ? <span className="font-semibold text-foreground">« {activeSegment.ap_ssid} »</span> : "de la K-Zone"}.</li>
                <li>Appuyez sur « Se connecter au Wi-Fi », ou saisissez ces identifiants sur la page de connexion qui s’ouvre.</li>
              </ol>
              <div className="space-y-2 mb-3">
                <CredentialRow label="Identifiant" value={credentials.username} />
                <CredentialRow label="Mot de passe" value={credentials.password} />
              </div>
              <Button asChild className="w-full h-11 font-semibold">
                <a href={credentials.loginUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="w-4 h-4 mr-2" /> Se connecter au Wi-Fi
                </a>
              </Button>
              <p className="text-[11px] text-muted-foreground text-center mt-2">
                Ces identifiants ne valent que pour cette session.
              </p>
            </>
          ) : (
            <p className="text-xs text-muted-foreground flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Préparation de votre accès Wi-Fi…
            </p>
          )}
        </div>

        {/* Progress bar */}
        <div className="mb-6">
          <div className="flex items-center justify-between text-xs text-muted-foreground mb-2">
            <span>{formatMinutes(Math.floor(usedSec / 60))} utilisé</span>
            <span>{formatMinutes(Math.floor(remainingSec / 60))} restantes</span>
          </div>
          <div className="h-2 rounded-full bg-muted overflow-hidden">
            <div
              className={cn(
                "h-full bg-primary transition-all duration-1000",
                progress > 90 && "bg-destructive"
              )}
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        {/* Pause (metered) or disconnect (legacy) */}
        {(!metered || running) && (
          <div className="mt-auto pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={handleDisconnect}
              disabled={disconnecting}
              className="w-full h-12 text-base font-semibold text-destructive border-destructive/30 hover:bg-destructive/10"
            >
              {disconnecting ? (
                <><Loader2 className="w-5 h-5 mr-2 animate-spin" /> {metered ? "Mise en pause…" : "Déconnexion…"}</>
              ) : metered ? (
                <><Pause className="w-5 h-5 mr-2" /> Mettre en pause</>
              ) : (
                <><Power className="w-5 h-5 mr-2" /> Déconnecter</>
              )}
            </Button>
            <p className="text-xs text-muted-foreground text-center mt-2">
              Votre temps non utilisé sera conservé sur ce bundle.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

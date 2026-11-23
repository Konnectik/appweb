"use client"

import { useEffect, useState } from "react"
import { MapCanvas } from "@/components/map/map-canvas"
import { Locate } from "lucide-react"
import type { AccessPoint as RealAccessPoint } from "@/lib/supabase/types"
import type { AccessPoint as MockAccessPoint } from "@/lib/mock-data"

type UserLocation = { latitude: number; longitude: number; accuracy_m: number; captured_at: string }

function distanceMeters(a: UserLocation, ap: MockAccessPoint) {
  const lat = ap.latitude ?? ap.lat
  const lng = ap.longitude ?? ap.lng
  if (typeof lat !== "number" || typeof lng !== "number") return undefined
  const toRad = (value: number) => value * Math.PI / 180
  const dLat = toRad(lat - a.latitude)
  const dLng = toRad(lng - a.longitude)
  const value = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(a.latitude)) * Math.cos(toRad(lat)) * Math.sin(dLng / 2) ** 2
  return 2 * 6_371_000 * Math.asin(Math.sqrt(value))
}

function toRealAP(m: MockAccessPoint): RealAccessPoint {
  return {
    id: m.id,
    provider_id: (m as any).provider_id ?? "",
    zone_label: (m as any).name ?? "K-Zone",
    location: (m as any).location ?? "",
    latitude: (m as any).latitude ?? null,
    longitude: (m as any).longitude ?? null,
    ssid: null,
    propagation_radius_m: (m as any).propagation_radius_m ?? 60,
    status: ((m as any).status ?? "online") as RealAccessPoint["status"],
    avg_rating: (m as any).rating ?? null,
    availability_status: ((m as any).status ?? "unknown") as RealAccessPoint["availability_status"],
    availability_checked_at: (m as any).availability_checked_at ?? null,
    availability_reason: (m as any).availability_reason ?? null,
    router_api_ok: null,
    hotspot_ok: null,
    tunnel_last_seen: null,
  }
}

interface MapScreenProps {
  accessPoints: MockAccessPoint[]
  onAPSelect: (ap: MockAccessPoint) => void
  onAPAccess?: (ap: MockAccessPoint) => void
  hasResumableBundle?: boolean
  resumableBundleMinutes?: number
  activeAPId?: string | null
  selectedAPId?: string | null
  onMapInteraction?: () => void
}

export function MapScreen({
  accessPoints,
  onAPSelect,
  onAPAccess,
  hasResumableBundle,
  resumableBundleMinutes,
  activeAPId,
  selectedAPId,
  onMapInteraction,
}: MapScreenProps) {
  const [userLocation, setUserLocation] = useState<UserLocation | null>(null)
  const [recenterTick, setRecenterTick] = useState(0)
  const [geoError, setGeoError] = useState<string | null>(null)

  // Follow the position while the map is open (proximity and the user marker
  // stay current without reload). On HTTPS the browser will prompt once.
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoError("Geolocation not supported by this browser")
      return
    }
    if (!window.isSecureContext) {
      setGeoError("Geolocation requires HTTPS")
      return
    }
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setUserLocation({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy_m: pos.coords.accuracy,
          captured_at: new Date(pos.timestamp).toISOString(),
        })
        setGeoError(null)
      },
      (err) => {
        const msg =
          err.code === err.PERMISSION_DENIED
            ? "Permission de localisation refusée"
            : err.code === err.POSITION_UNAVAILABLE
            ? "Position indisponible"
            : err.code === err.TIMEOUT
            ? "Délai de localisation dépassé"
            : err.message
        setGeoError(msg)
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 }
    )
    return () => navigator.geolocation.clearWatch(watchId)
  }, [])

  // Map raw items to the shape Leaflet expects, keep an index for original lookup
  const enrichedAPs = accessPoints.map((ap) => {
    if (!userLocation) return { ...ap, proximity_status: "unverified" as const, distance_m: undefined }
    const distance = distanceMeters(userLocation, ap)
    const radius = ap.propagation_radius_m ?? 0
    const accurate = userLocation.accuracy_m <= 100
    const verified = typeof distance === "number" && accurate && distance + userLocation.accuracy_m <= radius
    return {
      ...ap,
      distance_m: distance == null ? undefined : Math.round(distance),
      location_accuracy_m: userLocation.accuracy_m,
      proximity_status: verified ? "verified" as const
        : typeof distance === "number" && accurate && distance > radius ? "out-of-range" as const
        : "unverified" as const,
    }
  })
  const realAPs = enrichedAPs.map(toRealAP)
  const lookup = new Map(enrichedAPs.map((ap) => [ap.id, ap]))

  const handleSelect = (real: RealAccessPoint) => {
    const original = lookup.get(real.id)
    if (original) onAPSelect(original)
  }

  const handleAccess = (real: RealAccessPoint) => {
    const original = lookup.get(real.id)
    if (original) onAPAccess?.(original)
  }

  return (
    <div className="flex-1 relative overflow-hidden">
      <MapCanvas
        accessPoints={realAPs}
        userLocation={userLocation ? [userLocation.latitude, userLocation.longitude] : null}
        activeAPId={activeAPId}
        onAPSelect={handleSelect}
        onAPAccess={handleAccess}
        recenterTrigger={recenterTick}
        detailOpen={!!selectedAPId}
        onMapInteraction={onMapInteraction}
      />

      {/* Resumable bundle banner */}
      {hasResumableBundle && resumableBundleMinutes && resumableBundleMinutes > 0 && !activeAPId && (
        <div className="absolute top-4 left-4 right-4 bg-primary text-primary-foreground rounded-xl p-4 shadow-lg z-500 pointer-events-none">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-semibold">Bundle Active</p>
              <p className="text-xs opacity-90">
                {Math.floor(resumableBundleMinutes / 60)}h {resumableBundleMinutes % 60}m remaining
              </p>
            </div>
            <span className="text-xs bg-white/20 px-3 py-1.5 rounded-full font-medium">Tap a K-Zone</span>
          </div>
        </div>
      )}

      {/* Connected banner */}
      {activeAPId && (
        <div className="absolute top-4 left-4 right-4 bg-[#22C55E] text-white rounded-xl p-4 shadow-lg z-500 pointer-events-none">
          <div className="flex items-center gap-3">
            <div className="w-2 h-2 rounded-full bg-white animate-pulse" />
            <p className="text-sm font-semibold">Connected</p>
          </div>
        </div>
      )}

      {/* Geo error toast (non-blocking) */}
      {geoError && !userLocation && (
        <div className="absolute top-20 left-4 right-4 bg-card border border-border rounded-lg p-3 shadow-md z-500 text-xs text-muted-foreground">
          Location unavailable — showing default city view.
        </div>
      )}

      {/* Empty state when no APs are available */}
      {accessPoints.length === 0 && (
        <div className="absolute inset-x-0 bottom-24 z-500 pointer-events-none flex flex-col items-center px-6">
          <div className="bg-card/95 backdrop-blur-sm border border-border rounded-2xl p-5 shadow-xl max-w-xs flex flex-col items-center">
            <img src="/nowifi.png" alt="Aucun K-Zone" className="w-20 h-20 object-contain mb-3 opacity-90" />
            <p className="text-sm font-medium text-foreground text-center">Aucun K-Zone à proximité</p>
            <p className="text-xs text-muted-foreground text-center mt-1">Élargissez votre recherche ou revenez plus tard</p>
          </div>
        </div>
      )}

      {/* Recenter button */}
      <button
        type="button"
        onClick={() => setRecenterTick((t) => t + 1)}
        disabled={!userLocation}
        className="absolute bottom-4 right-4 w-12 h-12 bg-card rounded-full shadow-lg border border-border flex items-center justify-center hover:bg-muted transition-colors disabled:opacity-50 z-500"
        aria-label="Recenter map"
      >
        <Locate className="w-5 h-5 text-foreground" />
      </button>
    </div>
  )
}

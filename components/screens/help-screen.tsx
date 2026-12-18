"use client"

import { ArrowLeft, CircleHelp, MapPin, Wallet, Wifi } from "lucide-react"

export function HelpScreen({ onBack }: { onBack: () => void }) {
  const items = [
    {
      icon: MapPin,
      title: "Trouver une K-Zone",
      text: "Une K-Zone reste visible sur la carte même indisponible. La connexion exige une disponibilité récente et une proximité GPS vérifiée.",
    },
    {
      icon: Wallet,
      title: "Recharge et achat",
      text: "Une recharge peut rester en attente après un délai réseau. Ne relancez pas immédiatement : l’application conserve sa référence pour recevoir la confirmation tardive.",
    },
    {
      icon: Wifi,
      title: "Connexion et session",
      text: "Après activation, connectez-vous au SSID indiqué et terminez l’authentification du portail captif. L’état « configuré » ne garantit pas encore l’accès Internet.",
    },
  ]

  return (
    <div className="h-dvh bg-background flex flex-col pt-[env(safe-area-inset-top)]">
      <header className="flex items-center h-14 px-2 shrink-0 border-b border-border bg-card">
        <button type="button" onClick={onBack} className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-muted" aria-label="Retour">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="ml-2 text-lg font-semibold">Aide & support</h1>
      </header>
      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
        <div className="rounded-2xl bg-primary/10 border border-primary/20 p-5">
          <CircleHelp className="w-8 h-8 text-primary mb-3" />
          <h2 className="font-semibold">Comment utiliser Konnectik ?</h2>
          <p className="text-sm text-muted-foreground mt-1">Les vérifications ci-dessous protègent votre forfait lorsque le réseau d’une zone ne répond pas.</p>
        </div>
        {items.map(({ icon: Icon, title, text }) => (
          <section key={title} className="rounded-xl border border-border bg-card p-4 flex gap-3">
            <Icon className="w-5 h-5 text-primary shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold">{title}</h2>
              <p className="text-sm text-muted-foreground mt-1">{text}</p>
            </div>
          </section>
        ))}
        <a className="block rounded-xl border bg-card p-4 text-sm font-semibold text-primary" href="/legal" target="_blank" rel="noopener noreferrer">
          Conditions, confidentialité et conventions
        </a>
      </div>
    </div>
  )
}

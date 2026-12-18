import type { ReactNode } from "react"

export const metadata = {
  title: "Conditions et confidentialité | Konnectik",
  description: "Consultez les projets de conditions de Konnectik pour le pilote au Cameroun.",
}

export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <main lang="fr" className="mx-auto max-w-3xl px-5 py-8 sm:px-10 sm:py-12 print:p-0">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-3 border-b pb-5">
        <a href="/" className="flex items-center gap-2 text-xl font-bold">
          <img src="/logo-red.png" width="36" height="36" alt="" />Konnectik
        </a>
        <a href="/legal" className="text-sm font-semibold text-primary hover:underline print:hidden">
          Tous les documents
        </a>
      </header>
      <aside className="mb-7 border-l-4 border-primary pl-4 text-sm leading-relaxed">
        <strong>Projet en consultation, version 0.1 du 18 décembre 2026</strong>
        <p className="mt-1">Ces textes concernent le pilote au Cameroun. Ils restent à valider et ne remplacent pas les accords en vigueur.</p>
      </aside>
      {children}
      <footer className="mt-10 flex flex-wrap justify-between gap-3 border-t pt-5 text-sm">
        <a className="underline" href="mailto:hello@konnectik.cm">hello@konnectik.cm</a>
        <a href="/" className="text-primary hover:underline print:hidden">Retour à Konnectik</a>
      </footer>
    </main>
  )
}

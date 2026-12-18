import { documents } from "./documents"

export default function LegalIndex() {
  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Conditions et confidentialité</h1>
      <p className="mt-4 leading-7">Konnectik est une plateforme portée par Konnectik Group, nom provisoire du projet. Retrouvez ici les règles proposées pour utiliser une K-Zone, acheter du temps Wi-Fi ou devenir partenaire.</p>
      {["Utiliser Konnectik", "Travailler avec Konnectik"].map((heading, i) => (
        <section key={heading} className="mt-9">
          <h2 className="text-xl font-semibold">{heading}</h2>
          <ul className="mt-3 divide-y border-y">
            {(i === 0 ? documents.slice(0, 5) : documents.slice(5)).map(doc => (
              <li key={doc.slug}>
                <a href={`/legal/${doc.slug}`} className="group flex items-center justify-between gap-5 py-4">
                  <span>
                    <strong className="group-hover:text-primary">{doc.title}</strong>
                    <span className="mt-1 block text-sm leading-6 text-muted-foreground">{doc.intro}</span>
                  </span>
                  <span aria-hidden className="text-xl text-primary">→</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}

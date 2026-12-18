import { notFound } from "next/navigation"
import { documents } from "../documents"

export const dynamicParams = false
export const generateStaticParams = () => documents.map(({ slug }) => ({ slug }))

type Props = { params: Promise<{ slug: string }> }

async function documentFor({ params }: Props) {
  const { slug } = await params
  const doc = documents.find(item => item.slug === slug)
  if (!doc) notFound()
  return doc
}

export async function generateMetadata(props: Props) {
  const doc = await documentFor(props)
  return { title: `${doc.title} — Projet | Konnectik`, description: doc.intro }
}

export default async function DocumentPage(props: Props) {
  const doc = await documentFor(props)
  return (
    <article className="leading-7">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{doc.title}</h1>
      <p className="mt-4">{doc.intro}</p>
      {doc.sections.map(section => (
        <section className="mt-8" key={section.title}>
          <h2 className="text-xl font-bold print:break-after-avoid">{section.title}</h2>
          {section.paragraphs.map(text => (
            <p className="mt-3" key={text}>
              {text.split(/(hello@konnectik\.cm)/).map((part, i) =>
                part === "hello@konnectik.cm" ? <a key={i} className="underline" href={`mailto:${part}`}>{part}</a> : part
              )}
            </p>
          ))}
        </section>
      ))}
      <a className="mt-9 inline-block font-semibold text-primary hover:underline print:hidden" href="/legal">← Tous les documents</a>
    </article>
  )
}

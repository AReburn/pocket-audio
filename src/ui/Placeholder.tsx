interface Props {
  title: string;
  milestone: string;
  features: string[];
}

/** Temporary panel shown until a tab's milestone lands. */
export function Placeholder({ title, milestone, features }: Props) {
  return (
    <section class="placeholder">
      <h1>{title}</h1>
      <p>Coming in {milestone}</p>
      <ul>
        {features.map((f) => (
          <li key={f}>{f}</li>
        ))}
      </ul>
    </section>
  );
}

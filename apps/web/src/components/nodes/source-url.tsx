import { httpUrlSchema } from '@bible-artisan/contracts';

/** A citation's URL as a link only when it is a safe http(s) URL; otherwise plain text. */
export function SourceUrl({ url }: { url: string }) {
  if (!httpUrlSchema.safeParse(url).success) return <>{url}</>;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="link">
      {url} <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

const FOLDERS = [
  ['#a6cfa0', '#3b5f37', '#7fb378'],
  ['#8fbde0', '#2c547a', '#659bc6'],
  ['#ecc06a', '#7a5412', '#d09d3c'],
  ['#d99283', '#7a3425', '#bd6d5c'],
] as const;

/** A study keeps its folder's colour wherever it appears. */
function folderColours(studyId: string) {
  const sum = [...studyId].reduce((total, letter) => total + letter.charCodeAt(0), 0);
  return FOLDERS[sum % FOLDERS.length] ?? FOLDERS[0];
}

/** A study's folder beside its name in a list. */
export function StudyFolder({ studyId }: { studyId: string }) {
  const [fill, stroke] = folderColours(studyId);
  return (
    <svg aria-hidden="true" viewBox="0 0 22 18" className="h-[18px] w-[22px] shrink-0">
      <path
        d="M1 3a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2z"
        fill={fill}
        stroke={stroke}
        strokeWidth="1.4"
      />
    </svg>
  );
}

/** The same folder on a study's card, open, with the book in it when the study began at a passage. */
export function OpenStudyFolder({ studyId, passage }: { studyId: string; passage: boolean }) {
  const [fill, stroke, back] = folderColours(studyId);
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 96 84"
      className="h-auto w-24 shrink-0 transition-transform duration-200 group-hover:-translate-y-0.5 motion-reduce:transition-none"
    >
      <ellipse cx="48" cy="77" rx="42" ry="6" fill="var(--color-shade)" opacity=".16" />
      <g stroke={stroke} strokeWidth="1.75" strokeLinejoin="round">
        <path
          d="M10 22a5 5 0 0 1 5-5h20l7 8h38a5 5 0 0 1 5 5v40a5 5 0 0 1-5 5H15a5 5 0 0 1-5-5z"
          fill={back}
        />
        {passage ? null : (
          <>
            <path d="M22 26h44v30H22z" fill="#fdf9f3" transform="rotate(-5 44 40)" />
            <path d="M28 24h44v30H28z" fill="#fdf9f3" transform="rotate(3 50 40)" />
          </>
        )}
      </g>
      {passage ? <image href="/scene/book.webp" x="12" y="-8" width="72" height="72" /> : null}
      <path
        d="M5 43a4 4 0 0 1 4-4.500h78a4 4 0 0 1 4 4.500l-4.500 28a5 5 0 0 1-5 4H14.500a5 5 0 0 1-5-4z"
        fill={fill}
        stroke={stroke}
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path d="M11 43.500h74" stroke="#fff" strokeOpacity=".55" strokeWidth="2" />
    </svg>
  );
}

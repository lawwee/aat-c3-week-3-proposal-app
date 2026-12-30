import path from "node:path";
import { Document, Font, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { splitBlocks, type ProposalDocument } from "./proposal";

// The PDF's built-in fonts cannot show characters such as ₦ or ł. Each file
// covers one alphabet, and the next one is tried when a character is missing.
// Use .woff, not .woff2: accented letters in .woff2 files make react-pdf fail.
// next.config.ts copies these files into the Vercel build.
const FONTS = ["latin", "latin-ext", "vietnamese", "greek", "cyrillic"];
const fontDir = path.join(process.cwd(), "node_modules/@fontsource/noto-sans/files");
for (const name of FONTS) {
  Font.register({
    family: name,
    fonts: ([400, 700] as const).map((fontWeight) => ({
      src: path.join(fontDir, `noto-sans-${name}-${fontWeight}-normal.woff`),
      fontWeight,
    })),
  });
}
// Never split a word over two lines with a hyphen.
Font.registerHyphenationCallback((word) => [word]);

const styles = StyleSheet.create({
  page: { paddingVertical: 56, paddingHorizontal: 60, fontFamily: FONTS, fontSize: 10.5, lineHeight: 1.5, color: "#1f2933" },
  title: { fontSize: 20, fontWeight: 700, lineHeight: 1.3, marginBottom: 6 },
  meta: { color: "#5f6b76", marginBottom: 10 },
  heading: { fontSize: 14, fontWeight: 700, marginTop: 14, marginBottom: 4 },
  subheading: { fontSize: 11.5, fontWeight: 700, marginTop: 10, marginBottom: 4 },
  block: { marginBottom: 7 },
  bullet: { flexDirection: "row", marginBottom: 2 },
  dot: { width: 14 },
  bulletText: { flex: 1 },
  // Placed from the top (A4 is 842 high): with `bottom`, react-pdf misplaces it.
  footer: { position: "absolute", top: 800, left: 60, right: 60, textAlign: "center", fontSize: 8.5, color: "#5f6b76" },
});

// react-pdf prints a wrong symbol for a character that no font has. This writes
// arrows as "->", leaves out emoji and other symbols, and shows letters as "?".
async function printable() {
  const fonts = await Promise.all(
    FONTS.map(async (fontFamily) => {
      await Font.load({ fontFamily });
      return Font.getFont({ fontFamily })?.data;
    }),
  );
  const replace = (char: string) => {
    if (/\s/.test(char) || fonts.some((font) => font && "hasGlyphForCodePoint" in font && font.hasGlyphForCodePoint(char.codePointAt(0)!))) return char;
    if (char === "→") return "->";
    return /[\p{S}\p{M}\p{C}\p{Extended_Pictographic}]/u.test(char) ? "" : "?";
  };
  return (text: string) => Array.from(text.normalize("NFC"), replace).join("");
}

export async function renderProposalPdf(proposal: ProposalDocument) {
  const print = await printable();
  const document = {
    title: print(proposal.title),
    preparedBy: print(proposal.preparedBy),
    date: proposal.date,
    sections: proposal.sections.map((section) => ({ ...section, text: print(section.text) })),
  };
  return renderToBuffer(
    <Document title={document.title} author="Koya Talent" language="en">
      <Page size="A4" style={styles.page}>
        <Text style={styles.title}>{document.title}</Text>
        <Text style={styles.meta}>{`Prepared by ${document.preparedBy}\nDate: ${document.date}`}</Text>
        {document.sections.map(({ heading, level, text }) => (
          <View key={heading}>
            {/* minPresenceAhead keeps a heading on the same page as its text. */}
            <Text style={level === 2 ? styles.heading : styles.subheading} minPresenceAhead={48}>{heading}</Text>
            {splitBlocks(text).map(({ list, lines }, i) => (
              <View key={i} style={styles.block}>
                {list ? (
                  lines.map((line, j) => (
                    <View key={j} style={styles.bullet}>
                      <Text style={styles.dot}>•</Text>
                      <Text style={styles.bulletText}>{line}</Text>
                    </View>
                  ))
                ) : (
                  <Text>{lines.join("\n")}</Text>
                )}
              </View>
            ))}
          </View>
        ))}
        <Text style={styles.footer} fixed render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
      </Page>
    </Document>,
  );
}

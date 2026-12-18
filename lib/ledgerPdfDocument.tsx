// lib/ledgerPdfDocument.tsx — the Partners' ledger PDF (PR-32 Part F).
//
// STRICTLY the Owner's (the route is gated by lib/ledgerReport gateLedger).
// A4, generated on the server with @react-pdf/renderer — the same approach as
// the CV (lib/cv/pdfDocument.tsx): the react-pdf module is PASSED IN so this
// file also loads under the tsx test runner (scripts/test-ledger-pdf.mts).
//
// Every figure comes from lib/ledgerCore (ledgerTotals / profitSplit) — the
// page, the CSV and check:ledger read the same numbers. Voided entries are not
// in any table or total; they are listed in a short appendix.
// Brand colours: navy #151E6B, red #C20202 (lib/brand.ts literals — react-pdf
// cannot read a CSS custom property). Rupees "Rs 10,000".

import type * as ReactPdf from "@react-pdf/renderer";

import { BRAND, NEUTRAL } from "@/lib/brand";
import { registerCvFonts } from "@/lib/cv/pdfDocument";
import {
  LEDGER_DUE_RED,
  LEDGER_MUTED,
  LEDGER_THEME,
  LEDGER_TOTAL_BORDER_PT,
  type LedgerTone,
} from "@/lib/ledgerTheme";
import {
  KIND_LABEL,
  PARTNERS,
  PARTY_SHORT,
  avg3Span,
  dayLabel,
  dueLine,
  entryDateLabel,
  focusLines,
  focusTitle,
  monthGroups,
  monthLabel,
  rs,
  type LedgerEntry,
  type LedgerTotals,
  type ProfitSplit,
} from "@/lib/ledgerCore";

type RPdf = typeof ReactPdf;

export const LEDGER_PDF_FOOTER =
  "Tutor Mint (Pvt) Ltd · Internal, partners only";

const FONTS = ["Jakarta", "Naskh"];
const ZEBRA = "#F4F5FA";

/** "Rs 5,000" without a sign (a loss says "Loss" in words). */
const rsAbs = (n: number) => rs(Math.abs(n));

/** Between whom, in plain words for the PDF (no arrow glyphs). */
function between(e: LedgerEntry): string {
  const by = PARTY_SHORT[e.paidBy];
  const to = e.forParty ? PARTY_SHORT[e.forParty] : "";
  if (e.kind === "personal") return `${by} paid for ${to}`;
  if (e.kind === "repayment") return `${by} repaid ${to}`;
  if (e.kind === "transfer") return `${by} to ${to}`;
  if (e.kind === "contribution_returned") return `Returned to ${to}`;
  return by;
}

export type LedgerPdfArgs = {
  totals: LedgerTotals;
  split: ProfitSplit | null;
  preparedDay: string;
};

export function buildLedgerPdf(
  R: RPdf,
  { totals: t, split, preparedDay }: LedgerPdfArgs,
) {
  registerCvFonts(R);
  const { Document, Page, View, Text } = R;

  const s = {
    page: {
      fontFamily: FONTS,
      fontWeight: 500,
      fontSize: 9,
      color: NEUTRAL.slate800,
      paddingTop: 34,
      paddingBottom: 54,
      paddingHorizontal: 36,
    },
    h2: {
      fontSize: 11,
      fontWeight: 800,
      color: BRAND.navy,
      marginTop: 16,
      marginBottom: 6,
    },
    note: { fontSize: 8, color: NEUTRAL.slate700, marginBottom: 6 },
    row: {
      flexDirection: "row" as const,
      paddingVertical: 4,
      paddingHorizontal: 6,
    },
    head: {
      flexDirection: "row" as const,
      paddingVertical: 5,
      paddingHorizontal: 6,
      backgroundColor: BRAND.navy,
      color: "#FFFFFF",
      fontWeight: 700,
      fontSize: 8,
    },
    sub: {
      flexDirection: "row" as const,
      paddingVertical: 4,
      paddingHorizontal: 6,
      backgroundColor: BRAND.tintNavy,
      fontWeight: 700,
      color: BRAND.navy,
    },
    total: {
      flexDirection: "row" as const,
      paddingVertical: 5,
      paddingHorizontal: 6,
      borderTopWidth: 1.2,
      borderTopColor: BRAND.navy,
      fontWeight: 800,
      color: BRAND.navy,
    },
    amt: { textAlign: "right" as const },
  };

  type Col = { label: string; w: number | string; right?: boolean };
  const Table = ({
    cols,
    rows,
    foot,
  }: {
    cols: Col[];
    rows: { cells: string[]; kind?: "sub" | "zebra" | "plain" }[];
    foot?: string[];
  }) => (
    <View>
      <View style={s.head} fixed={false}>
        {cols.map((c) => (
          <Text key={c.label} style={{ width: c.w, ...(c.right ? s.amt : {}) }}>
            {c.label}
          </Text>
        ))}
      </View>
      {rows.map((r, i) => (
        <View
          key={i}
          wrap={false}
          style={
            r.kind === "sub"
              ? s.sub
              : {
                  ...s.row,
                  backgroundColor: r.kind === "zebra" ? ZEBRA : "#FFFFFF",
                }
          }
        >
          {r.cells.map((c, j) => (
            <Text
              key={j}
              style={{ width: cols[j].w, ...(cols[j].right ? s.amt : {}) }}
            >
              {c}
            </Text>
          ))}
        </View>
      ))}
      {foot && (
        <View style={s.total} wrap={false}>
          {foot.map((c, j) => (
            <Text
              key={j}
              style={{ width: cols[j].w, ...(cols[j].right ? s.amt : {}) }}
            >
              {c}
            </Text>
          ))}
        </View>
      )}
    </View>
  );

  // PR-34: the summary cards take lib/ledgerTheme's tinted grounds — the same
  // values as the page. A Due figure above 0 is red; a Total card has a bold
  // border in the partner's colour.
  const Card = ({
    label,
    value,
    sub,
    sub2,
    tone,
    red,
    total,
  }: {
    label: string;
    value: string;
    sub?: string;
    sub2?: string;
    tone: LedgerTone;
    red?: boolean;
    total?: boolean;
  }) => (
    <View
      wrap={false}
      style={{
        flex: 1,
        backgroundColor: LEDGER_THEME[tone].bg,
        borderWidth: total ? LEDGER_TOTAL_BORDER_PT : 0,
        borderColor: LEDGER_THEME[tone].ink,
        borderRadius: 5,
        padding: 8,
      }}
    >
      <Text style={{ fontSize: 7.5, color: LEDGER_MUTED, fontWeight: 700 }}>
        {label}
      </Text>
      <Text
        style={{
          fontSize: 13,
          fontWeight: 800,
          color: red ? LEDGER_DUE_RED : LEDGER_THEME[tone].ink,
          marginTop: 3,
          lineHeight: 1.2,
        }}
      >
        {value}
      </Text>
      {sub ? (
        <Text style={{ fontSize: 7.5, color: LEDGER_MUTED, marginTop: 3 }}>
          {sub}
        </Text>
      ) : null}
      {sub2 ? (
        <Text style={{ fontSize: 7.5, color: LEDGER_MUTED, marginTop: 2 }}>
          {sub2}
        </Text>
      ) : null}
    </View>
  );

  const multiMonth = t.period.from.slice(0, 7) !== t.period.to.slice(0, 7);
  const businessCols: Col[] = [
    { label: "Date", w: "15%" },
    { label: "Detail", w: "37%" },
    { label: "Category", w: "20%" },
    { label: "Paid by", w: "14%" },
    { label: "Amount", w: "14%", right: true },
  ];
  const businessRows: { cells: string[]; kind?: "sub" | "zebra" | "plain" }[] =
    [];
  const bizCells = (e: LedgerEntry) => [
    entryDateLabel(e),
    e.detail,
    e.kind === "expense" ? (e.category ?? "") : KIND_LABEL[e.kind],
    between(e),
    rs(e.amount),
  ];
  if (multiMonth) {
    for (const g of monthGroups(t.business)) {
      g.entries.forEach((e, i) =>
        businessRows.push({
          cells: bizCells(e),
          kind: i % 2 ? "zebra" : "plain",
        }),
      );
      const spent = g.entries
        .filter((e) => e.kind === "expense")
        .reduce((n, e) => n + e.amount, 0);
      businessRows.push({
        cells: [
          monthLabel(g.month),
          "Month subtotal (expenses)",
          "",
          "",
          rs(spent),
        ],
        kind: "sub",
      });
    }
  } else {
    t.business.forEach((e, i) =>
      businessRows.push({
        cells: bizCells(e),
        kind: i % 2 ? "zebra" : "plain",
      }),
    );
  }

  const due = dueLine(t.due);

  return (
    <Document
      title={`TutorMint — Partners' ledger — ${t.period.label}`}
      author="Tutor Mint (Pvt) Ltd"
      subject="Partners' ledger (internal, partners only)"
    >
      <Page size="A4" style={s.page}>
        {/* No lineHeight on the Page: inherited, react-pdf does not draw the
            footer's "Page X of Y" render Text (found in PR-32). */}
        <View>
          {/* Header */}
          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "flex-end",
              borderBottomWidth: 2,
              borderBottomColor: BRAND.red,
              paddingBottom: 8,
            }}
          >
            <View>
              <Text
                style={{
                  fontSize: 18,
                  fontWeight: 800,
                  color: BRAND.navy,
                  lineHeight: 1.2,
                }}
              >
                Tutor<Text style={{ color: BRAND.red }}>Mint</Text>
              </Text>
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: 800,
                  color: BRAND.navy,
                  lineHeight: 1.2,
                  marginTop: 4,
                }}
              >
                Partners&apos; ledger
              </Text>
            </View>
            <View style={{ alignItems: "flex-end" }}>
              <Text
                style={{ fontSize: 10, fontWeight: 700, color: BRAND.navy }}
              >
                {t.period.label}
              </Text>
              <Text
                style={{ fontSize: 8, color: NEUTRAL.slate700, marginTop: 2 }}
              >
                Prepared {dayLabel(preparedDay)}
              </Text>
            </View>
          </View>

          {/* Summary (PR-34): row 1 business spending, Monthly infrastructure,
              Monthly salaries; then one row of three per partner (PR-33). */}
          <View style={{ flexDirection: "row", gap: 6, marginTop: 12 }}>
            <Card
              label={`Business spending · ${t.period.label}`}
              value={rs(t.spending)}
              sub={`${t.business.filter((e) => e.kind === "expense").length} expenses this period`}
              tone="spending"
            />
            <Card
              label={focusTitle("Monthly infrastructure", t.period)}
              value={rs(t.infra.total)}
              sub={focusLines(t.infra)[0]}
              sub2={focusLines(t.infra)[1]}
              tone="infra"
            />
            <Card
              label={focusTitle("Monthly salaries", t.period)}
              value={rs(t.salaries.total)}
              sub={focusLines(t.salaries)[0]}
              sub2={focusLines(t.salaries)[1]}
              tone="salaries"
            />
          </View>
          {PARTNERS.map((p) => (
            <View key={p} style={{ flexDirection: "row", gap: 6, marginTop: 6 }}>
              <Card
                label={`Due to ${PARTY_SHORT[p]}`}
                value={rs(t.dueTo[p])}
                sub="Personal amounts minus repayments"
                tone={p}
                red={t.dueTo[p] > 0}
              />
              <Card
                label={`${PARTY_SHORT[p]}'s investment in TutorMint`}
                value={rs(t.investment[p])}
                sub={`Share ${t.share[p]}`}
                tone={p}
              />
              <Card
                label={`Total of ${PARTY_SHORT[p]}'s money (due + investment)`}
                value={rs(t.partnerTotal[p])}
                sub={`${rs(t.dueTo[p])} + ${rs(t.investment[p])}`}
                tone={p}
                total
              />
            </View>
          ))}
          <Text style={{ ...s.note, marginTop: 5 }}>
            {due}. Due, investment and totals are cumulative from the first
            entry to {dayLabel(t.period.to)}. Spending is this period only.
            Infrastructure counts {t.infraCategories.join(", ") || "no category"};
            salaries count Staff salaries. Each 3-month average covers{" "}
            {avg3Span(t.infra)}, a month with no spending counted as 0, rounded
            down.
          </Text>

          {/* Spending by category */}
          <Text style={s.h2} minPresenceAhead={60}>Spending by category</Text>
          {t.byCategory.length === 0 ? (
            <Text style={s.note}>No business spending in this period.</Text>
          ) : (
            <Table
              cols={[
                { label: "Category", w: "60%" },
                { label: "Amount", w: "25%", right: true },
                { label: "Share", w: "15%", right: true },
              ]}
              rows={t.byCategory.map((c, i) => ({
                cells: [c.category, rs(c.amount), c.share],
                kind: i % 2 ? "zebra" : "plain",
              }))}
              foot={["Total", rs(t.spending), t.spending > 0 ? "100%" : ""]}
            />
          )}

          {/* Business entries */}
          <Text style={s.h2} minPresenceAhead={60}>Business entries</Text>
          {t.business.length === 0 ? (
            <Text style={s.note}>No business entries in this period.</Text>
          ) : (
            <Table
              cols={businessCols}
              rows={businessRows}
              foot={["", "Total business spending", "", "", rs(t.spending)]}
            />
          )}

          {/* Personal amounts, repayments and transfers */}
          <Text style={s.h2} minPresenceAhead={60}>Personal amounts, repayments and transfers</Text>
          <Text style={s.note}>
            Kept apart from the business entries: none of these is business
            spending.
          </Text>
          {t.side.length === 0 ? (
            <Text style={s.note}>None in this period.</Text>
          ) : (
            <Table
              cols={[
                { label: "Date", w: "15%" },
                { label: "Detail", w: "35%" },
                { label: "Type", w: "17%" },
                { label: "Between", w: "19%" },
                { label: "Amount", w: "14%", right: true },
              ]}
              rows={t.side.map((e, i) => ({
                cells: [
                  entryDateLabel(e),
                  e.detail,
                  KIND_LABEL[e.kind],
                  between(e),
                  rs(e.amount),
                ],
                kind: i % 2 ? "zebra" : "plain",
              }))}
            />
          )}
          <Text style={{ ...s.note, marginTop: 5 }}>
            At {dayLabel(t.period.to)}: {due}. Transfers net this period:{" "}
            {rs(t.transfersNet)}.
          </Text>

          {/* Profit split — only when the Owner's switch is on */}
          {split ? (
            <View wrap={false}>
              <Text style={s.h2} minPresenceAhead={60}>Profit after expenses</Text>
              <Table
                cols={[
                  { label: "Line", w: "70%" },
                  { label: "Amount", w: "30%", right: true },
                ]}
                rows={[
                  {
                    cells: [
                      "Money earned (paid amounts received)",
                      rs(split.earned),
                    ],
                    kind: "plain",
                  },
                  {
                    cells: ["Business expenses", rs(split.expenses)],
                    kind: "zebra",
                  },
                  {
                    cells: [
                      split.loss ? "Loss" : "Profit",
                      rsAbs(split.profit),
                    ],
                    kind: "sub",
                  },
                  ...(split.loss
                    ? [
                        {
                          cells: ["A loss: no share is paid out.", ""],
                          kind: "plain" as const,
                        },
                      ]
                    : (["alee", "mohsin"] as const).flatMap((p, i) => [
                        {
                          cells: [
                            `${PARTY_SHORT[p]}'s share (${split.pct[p]}%)`,
                            rs(split.shares[p].share),
                          ],
                          kind: (i % 2 ? "zebra" : "plain") as
                            "zebra" | "plain",
                        },
                        ...(split.deductDue && split.shares[p].dueDeducted > 0
                          ? [
                              {
                                cells: [
                                  `${PARTY_SHORT[p]}'s share after the amount due (${rs(split.shares[p].dueDeducted)} deducted)`,
                                  rs(split.shares[p].afterDue),
                                ],
                                kind: "plain" as const,
                              },
                            ]
                          : []),
                      ])),
                ]}
              />
            </View>
          ) : null}

          {/* Voided — appendix */}
          {t.voided.length > 0 ? (
            <View>
              <Text style={s.h2} minPresenceAhead={60}>
                Appendix — voided entries (not in any total)
              </Text>
              <Table
                cols={[
                  { label: "Date", w: "15%" },
                  { label: "Detail", w: "33%" },
                  { label: "Amount", w: "14%", right: true },
                  { label: "Reason", w: "38%" },
                ]}
                rows={t.voided.map((e, i) => ({
                  cells: [
                    entryDateLabel(e),
                    e.detail,
                    rs(e.amount),
                    e.voidReason ?? "",
                  ],
                  kind: i % 2 ? "zebra" : "plain",
                }))}
              />
            </View>
          ) : null}
        </View>

        {/* Footer on every page (react-pdf: fixed, absolutely placed Text on the Page itself). */}
        <View
          fixed
          style={{
            position: "absolute",
            bottom: 34,
            left: 36,
            right: 36,
            borderTopWidth: 0.8,
            borderTopColor: NEUTRAL.gray300,
          }}
        />
        <Text
          fixed
          style={{
            position: "absolute",
            bottom: 20,
            left: 36,
            fontSize: 7.5,
            color: NEUTRAL.slate700,
          }}
        >
          {LEDGER_PDF_FOOTER}
        </Text>
        <Text
          fixed
          style={{
            position: "absolute",
            bottom: 20,
            left: 36,
            right: 36,
            textAlign: "right",
            fontSize: 7.5,
            color: NEUTRAL.slate700,
          }}
          render={({ pageNumber, totalPages }) =>
            `Page ${pageNumber} of ${totalPages}`
          }
        />
      </Page>
    </Document>
  );
}

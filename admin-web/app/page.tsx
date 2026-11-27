import type { Metadata } from "next";
import LoadqOpsHome from "@/components/LoadqOpsHome";

// admin.loadq.ca — the LoadQ operations front door: loading sheet, operating switches,
// live board. (Moved here from the shared Kolis admin-web; LoadQ and Kolis are
// separate businesses.)
export const metadata: Metadata = {
  metadataBase: new URL("https://admin.loadq.ca"),
  title: "LoadQ — Operations",
  description: "Loading sheet, operating switches and the live board for Concord Express Co Inc.",
  robots: { index: false, follow: false },
  alternates: { canonical: "https://admin.loadq.ca" },
};

export default function Home() {
  return <LoadqOpsHome />;
}

import { load } from "../../lib/data";
export function GET() {
  return new Response(JSON.stringify(load("items/items.json", { items: [] })), { headers: { "Content-Type": "application/json" } });
}

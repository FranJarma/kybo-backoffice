import { createRoot } from "react-dom/client";
import {
  useQueryState,
  useUrlQuery,
} from "../../src/components/ui/use-query-state";
import {
  queryEnum,
  queryInteger,
  queryString,
} from "../../src/lib/query-state";
import { QueryStateProvider } from "./query-state-provider";

const tabCodec = queryEnum(["new", "history"], "new");
const statusCodec = queryEnum(["all", "open", "closed"], "all");
const textCodec = queryString();
const integerCodec = queryInteger();

function Tabs() {
  const [tab, setTab] = useQueryState("selectedTab", tabCodec);
  return (
    <div>
      <output data-testid="tab">{tab}</output>
      <button onClick={() => setTab("new")}>New</button>
      <button onClick={() => setTab("history")}>History</button>
    </div>
  );
}

function Filters() {
  const [status, setStatus] = useQueryState("status", statusCodec, {
    resetKeys: ["offset"],
  });
  return (
    <div>
      <output data-testid="status">{status}</output>
      <button onClick={() => setStatus("open")}>Open</button>
      <button onClick={() => setStatus("closed")}>Closed</button>
    </div>
  );
}

function Search() {
  const [search, setSearch] = useQueryState("q", textCodec, {
    mode: "replace",
    resetKeys: ["offset"],
  });
  return (
    <div>
      <output data-testid="search">{search}</output>
      <button
        onClick={() =>
          setTimeout(() => setSearch((current) => `${current} tea`), 300)
        }
      >
        Delayed search
      </button>
    </div>
  );
}

function Paging() {
  const [offset, setOffset] = useQueryState("offset", integerCodec);
  return (
    <div>
      <output data-testid="offset">{offset}</output>
      <button
        onClick={() => {
          setOffset((value) => value + 1);
          setOffset((value) => value + 1);
        }}
      >
        Increment twice
      </button>
    </div>
  );
}

function Compound() {
  const { query, updateQuery } = useUrlQuery();
  return (
    <div>
      <output data-testid="account">{query.get("account")}</output>
      <button
        onClick={() => updateQuery({ q: "fresh", account: null }, "replace")}
      >
        Update query
      </button>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <QueryStateProvider>
    <Tabs />
    <Filters />
    <Search />
    <Paging />
    <Compound />
  </QueryStateProvider>,
);

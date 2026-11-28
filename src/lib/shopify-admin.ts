/**
 * Shopify Admin API client for the site backend ("IC3 Site Backend" app).
 *
 * Authenticates with OAuth client credentials (SHOPIFY_ADMIN_CLIENT_ID /
 * SHOPIFY_ADMIN_CLIENT_SECRET) and caches the short-lived access token in
 * module scope. Used by the contact and newsletter API routes to store all
 * customer data directly in Shopify — no third-party services.
 *
 * Server-only. Do not import from client components.
 */
import "server-only";

const domain = process.env.SHOPIFY_STORE_DOMAIN;
const clientId = process.env.SHOPIFY_ADMIN_CLIENT_ID;
const clientSecret = process.env.SHOPIFY_ADMIN_CLIENT_SECRET;
const ADMIN_API_VERSION = "2025-07";

export const isAdminConfigured = Boolean(domain && clientId && clientSecret);

let cachedToken: { token: string; expiresAt: number } | null = null;

async function getAccessToken(): Promise<string> {
  if (!domain || !clientId || !clientSecret) {
    throw new Error(
      "Shopify Admin API is not configured — set SHOPIFY_ADMIN_CLIENT_ID and SHOPIFY_ADMIN_CLIENT_SECRET.",
    );
  }
  if (cachedToken && Date.now() < cachedToken.expiresAt) {
    return cachedToken.token;
  }
  const res = await fetch(`https://${domain}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "client_credentials",
    }),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Failed to get Shopify admin token: ${res.status}`);
  }
  const json = (await res.json()) as {
    access_token: string;
    expires_in: number;
  };
  cachedToken = {
    token: json.access_token,
    // refresh a minute before actual expiry
    expiresAt: Date.now() + (json.expires_in - 60) * 1000,
  };
  return json.access_token;
}

/** Exported for the one-off import into the shop's own database. */
export async function adminGraphql<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const token = await getAccessToken();
  const res = await fetch(
    `https://${domain}/admin/api/${ADMIN_API_VERSION}/graphql.json`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": token,
      },
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
    },
  );
  if (!res.ok) {
    throw new Error(`Shopify Admin API request failed: ${res.status}`);
  }
  const json = (await res.json()) as {
    data?: T;
    errors?: { message: string }[];
  };
  if (json.errors?.length) {
    throw new Error(
      `Shopify Admin GraphQL error: ${json.errors.map((e) => e.message).join("; ")}`,
    );
  }
  if (!json.data) throw new Error("Shopify Admin API returned no data");
  return json.data;
}

type CustomerNode = { id: string; note: string | null; tags: string[] };

async function findCustomerByEmail(
  email: string,
): Promise<CustomerNode | null> {
  const data = await adminGraphql<{
    customers: { edges: { node: CustomerNode }[] };
  }>(
    /* GraphQL */ `
      query ($query: String!) {
        customers(first: 1, query: $query) {
          edges {
            node {
              id
              note
              tags
            }
          }
        }
      }
    `,
    // Backslash-escapa citattecken istället för att tysta bort dem, så att
    // ingen del av adressen kan bryta ut ur strängen i Shopifys sökspråk.
    { query: `email:'${email.replace(/(['\\])/g, "\\$1")}'` },
  );
  return data.customers.edges[0]?.node ?? null;
}

function assertNoUserErrors(
  label: string,
  userErrors: { message: string }[] | undefined,
) {
  if (userErrors?.length) {
    throw new Error(
      `${label}: ${userErrors.map((e) => e.message).join("; ")}`,
    );
  }
}

/** Taggar vi sätter på kunder. Ändras de här måste vyn i /admin följa med. */
export const TAGS = {
  newsletter: "nyhetsbrev",
  club: "ic3-klubb",
  contact: "kontaktformular",
} as const;

/** Var anmälan gjordes — styr vilka taggar kunden får. */
export type SignupSource = "nyhetsbrev" | "klubb";

function tagsForSource(source: SignupSource): string[] {
  // Klubbmedlemmar är alltid även nyhetsbrevsprenumeranter — det är samma
  // utskick. Taggen ic3-klubb är det som ger tidig access.
  return source === "klubb"
    ? [TAGS.newsletter, TAGS.club]
    : [TAGS.newsletter];
}

/**
 * Nyhetsbrev/klubbanmälan → Shopify-kund med marknadsföringssamtycke
 * (single opt-in) och rätt taggar. Idempotent vid upprepade anmälningar.
 */
export async function upsertNewsletterSubscriber(
  email: string,
  source: SignupSource = "nyhetsbrev",
): Promise<void> {
  const existing = await findCustomerByEmail(email);
  const wantedTags = tagsForSource(source);
  const consent = {
    marketingState: "SUBSCRIBED",
    marketingOptInLevel: "SINGLE_OPT_IN",
  };

  if (existing) {
    const data = await adminGraphql<{
      customerEmailMarketingConsentUpdate: {
        userErrors: { message: string }[];
      };
    }>(
      /* GraphQL */ `
        mutation ($input: CustomerEmailMarketingConsentUpdateInput!) {
          customerEmailMarketingConsentUpdate(input: $input) {
            userErrors {
              message
            }
          }
        }
      `,
      { input: { customerId: existing.id, emailMarketingConsent: consent } },
    );
    assertNoUserErrors(
      "consent update",
      data.customerEmailMarketingConsentUpdate.userErrors,
    );
    const missingTags = wantedTags.filter((t) => !existing.tags.includes(t));
    if (missingTags.length) {
      const tagData = await adminGraphql<{
        tagsAdd: { userErrors: { message: string }[] };
      }>(
        /* GraphQL */ `
          mutation ($id: ID!, $tags: [String!]!) {
            tagsAdd(id: $id, tags: $tags) {
              userErrors {
                message
              }
            }
          }
        `,
        { id: existing.id, tags: missingTags },
      );
      assertNoUserErrors("tag add", tagData.tagsAdd.userErrors);
    }
    return;
  }

  const data = await adminGraphql<{
    customerCreate: {
      customer: { id: string } | null;
      userErrors: { message: string }[];
    };
  }>(
    /* GraphQL */ `
      mutation ($input: CustomerInput!) {
        customerCreate(input: $input) {
          customer {
            id
          }
          userErrors {
            message
          }
        }
      }
    `,
    {
      input: {
        email,
        tags: wantedTags,
        emailMarketingConsent: consent,
      },
    },
  );
  assertNoUserErrors("customer create", data.customerCreate.userErrors);
}

/**
 * Contact form → message stored as a note on the Shopify customer record,
 * tagged "kontaktformular" (used by Shopify Flow to notify the team).
 */
export async function recordContactMessage(input: {
  name: string;
  email: string;
  topic: string;
  message: string;
}): Promise<void> {
  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
  const entry = `[${stamp} UTC] ${input.topic}\nFrån: ${input.name}\n${input.message}`;

  const existing = await findCustomerByEmail(input.email);

  if (existing) {
    const note = existing.note ? `${entry}\n\n---\n\n${existing.note}` : entry;
    const data = await adminGraphql<{
      customerUpdate: { userErrors: { message: string }[] };
    }>(
      /* GraphQL */ `
        mutation ($input: CustomerInput!) {
          customerUpdate(input: $input) {
            userErrors {
              message
            }
          }
        }
      `,
      // Shopify notes cap at 5000 chars — keep the newest messages.
      { input: { id: existing.id, note: note.slice(0, 4900) } },
    );
    assertNoUserErrors("customer update", data.customerUpdate.userErrors);
    const tagData = await adminGraphql<{
      tagsAdd: { userErrors: { message: string }[] };
    }>(
      /* GraphQL */ `
        mutation ($id: ID!, $tags: [String!]!) {
          tagsAdd(id: $id, tags: $tags) {
            userErrors {
              message
            }
          }
        }
      `,
      { id: existing.id, tags: ["kontaktformular"] },
    );
    assertNoUserErrors("tag add", tagData.tagsAdd.userErrors);
    return;
  }

  const [firstName, ...rest] = input.name.split(/\s+/);
  const data = await adminGraphql<{
    customerCreate: {
      customer: { id: string } | null;
      userErrors: { message: string }[];
    };
  }>(
    /* GraphQL */ `
      mutation ($input: CustomerInput!) {
        customerCreate(input: $input) {
          customer {
            id
          }
          userErrors {
            message
          }
        }
      }
    `,
    {
      input: {
        email: input.email,
        firstName,
        lastName: rest.join(" ") || undefined,
        note: entry.slice(0, 4900),
        tags: ["kontaktformular"],
      },
    },
  );
  assertNoUserErrors("customer create", data.customerCreate.userErrors);
}

/* -------------------------------------------------------------------------
 * Läsning för /admin — hela kundbilden på ett ställe.
 *
 * Varje sektion hämtas för sig och fångar sitt eget fel, så att en saknad
 * behörighet (t.ex. read_orders) inte släcker hela sidan utan bara visar vad
 * som behöver åtgärdas i Shopify.
 * ---------------------------------------------------------------------- */

export type AdminOrder = {
  name: string;
  createdAt: string;
  total: string;
  currency: string;
  financialStatus: string;
  fulfillmentStatus: string;
  customerName: string;
  email: string | null;
  city: string | null;
  tracking: { number: string; url: string | null; company: string | null }[];
};

export type AdminCustomer = {
  id: string;
  email: string | null;
  name: string;
  createdAt: string;
  tags: string[];
  orders: number;
  spent: number;
  currency: string;
  subscribed: boolean;
  note: string | null;
};

export type ContactMessage = {
  customerName: string;
  email: string | null;
  /** Första raden i noteringen: "[datum] ämne". */
  header: string;
  body: string;
};

export type Section<T> = { data: T; error: string | null };

function errorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/access denied|not approved|scope/i.test(msg)) {
    return `Appen saknar behörighet i Shopify: ${msg}`;
  }
  return msg;
}

/** Senaste ordrarna med betal-, leverans- och spårningsstatus. */
export async function getRecentOrders(
  first = 25,
): Promise<Section<AdminOrder[]>> {
  try {
    const data = await adminGraphql<{
      orders: {
        edges: {
          node: {
            name: string;
            createdAt: string;
            displayFinancialStatus: string | null;
            displayFulfillmentStatus: string | null;
            totalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
            customer: { firstName: string | null; lastName: string | null; email: string | null } | null;
            shippingAddress: { city: string | null } | null;
            fulfillments: {
              trackingInfo: { number: string | null; url: string | null; company: string | null }[];
            }[];
          };
        }[];
      };
    }>(
      /* GraphQL */ `
        query ($first: Int!) {
          orders(first: $first, sortKey: CREATED_AT, reverse: true) {
            edges {
              node {
                name
                createdAt
                displayFinancialStatus
                displayFulfillmentStatus
                totalPriceSet {
                  shopMoney {
                    amount
                    currencyCode
                  }
                }
                customer {
                  firstName
                  lastName
                  email
                }
                shippingAddress {
                  city
                }
                fulfillments(first: 5) {
                  trackingInfo {
                    number
                    url
                    company
                  }
                }
              }
            }
          }
        }
      `,
      { first },
    );

    const orders = data.orders.edges.map(({ node }) => ({
      name: node.name,
      createdAt: node.createdAt,
      total: node.totalPriceSet.shopMoney.amount,
      currency: node.totalPriceSet.shopMoney.currencyCode,
      financialStatus: node.displayFinancialStatus ?? "OKÄND",
      fulfillmentStatus: node.displayFulfillmentStatus ?? "OKÄND",
      customerName:
        [node.customer?.firstName, node.customer?.lastName]
          .filter(Boolean)
          .join(" ") || "—",
      email: node.customer?.email ?? null,
      city: node.shippingAddress?.city ?? null,
      tracking: node.fulfillments
        .flatMap((f) => f.trackingInfo)
        .filter((t): t is { number: string; url: string | null; company: string | null } =>
          Boolean(t.number),
        ),
    }));
    return { data: orders, error: null };
  } catch (err) {
    return { data: [], error: errorMessage(err) };
  }
}

/**
 * Alla kunder, sidbrutet. Butiken har hundratals kunder, inte hundratusentals,
 * så vi hämtar hela listan och räknar lokalt istället för fem separata
 * count-frågor — det ger samtidigt underlaget till listorna på sidan.
 */
export async function getCustomers(): Promise<Section<AdminCustomer[]>> {
  const all: AdminCustomer[] = [];
  try {
    let cursor: string | null = null;
    // Tak på 5 sidor (1250 kunder) så en oväntat stor lista aldrig kan hänga sidan.
    for (let page = 0; page < 5; page += 1) {
      const data: {
        customers: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          edges: {
            node: {
              id: string;
              email: string | null;
              firstName: string | null;
              lastName: string | null;
              createdAt: string;
              tags: string[];
              note: string | null;
              numberOfOrders: string;
              amountSpent: { amount: string; currencyCode: string };
              emailMarketingConsent: { marketingState: string } | null;
            };
          }[];
        };
      } = await adminGraphql(
        /* GraphQL */ `
          query ($after: String) {
            customers(first: 250, after: $after, sortKey: CREATED_AT, reverse: true) {
              pageInfo {
                hasNextPage
                endCursor
              }
              edges {
                node {
                  id
                  email
                  firstName
                  lastName
                  createdAt
                  tags
                  note
                  numberOfOrders
                  amountSpent {
                    amount
                    currencyCode
                  }
                  emailMarketingConsent {
                    marketingState
                  }
                }
              }
            }
          }
        `,
        { after: cursor },
      );

      for (const { node } of data.customers.edges) {
        all.push({
          id: node.id,
          email: node.email,
          name:
            [node.firstName, node.lastName].filter(Boolean).join(" ") ||
            node.email ||
            "—",
          createdAt: node.createdAt,
          tags: node.tags,
          orders: Number(node.numberOfOrders) || 0,
          spent: Number(node.amountSpent.amount) || 0,
          currency: node.amountSpent.currencyCode,
          subscribed:
            node.emailMarketingConsent?.marketingState === "SUBSCRIBED",
          note: node.note,
        });
      }
      if (!data.customers.pageInfo.hasNextPage) break;
      cursor = data.customers.pageInfo.endCursor;
    }
    return { data: all, error: null };
  } catch (err) {
    return { data: all, error: errorMessage(err) };
  }
}

/**
 * Kontaktformulärets meddelanden. De lagras som noteringar på kundkortet
 * (se recordContactMessage), separerade med "---", nyaste först.
 */
export function contactMessagesFrom(
  customers: AdminCustomer[],
): ContactMessage[] {
  const messages: ContactMessage[] = [];
  for (const customer of customers) {
    if (!customer.tags.includes(TAGS.contact) || !customer.note) continue;
    for (const entry of customer.note.split("\n\n---\n\n")) {
      const trimmed = entry.trim();
      if (!trimmed) continue;
      const [header, ...rest] = trimmed.split("\n");
      messages.push({
        customerName: customer.name,
        email: customer.email,
        header,
        body: rest.join("\n").trim(),
      });
    }
  }
  return messages;
}

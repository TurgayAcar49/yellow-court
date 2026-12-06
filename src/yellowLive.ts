import type { Allocation } from "./types.ts";

interface YellowClient {
  getUserAddress(): string;
  getBalances(wallet: string): Promise<Array<{ asset: string; amount: { toString(): string } }>>;
  registerApp(id: string, metadata: string, creationApprovalNotRequired: boolean): Promise<void>;
  createAppSession(definition: unknown, data: string, sigs: string[]): Promise<{ appSessionId: string }>;
  getAppSessions(query: { appSessionId: string }): Promise<{
    sessions: Array<{ version: bigint; allocations: unknown }>;
  }>;
  submitAppSessionDeposit(update: unknown, sigs: string[], asset: string, amount: unknown): Promise<unknown>;
  submitAppState(update: unknown, sigs: string[]): Promise<unknown>;
  close(): Promise<void>;
}

interface AppSigner {
  signMessage(payload: string): Promise<string>;
}

/**
 * Sandbox path for a real Yellow node.
 *
 * The default demo does not call this. The local room enforces the same
 * three rules: unanimous quorum, a constant-sum operate, and a close that
 * restates the current allocation. This function is the step that moves
 * value on the sandbox, and it stops if the client balance is short.
 * Three keys in one process is a local test, which the Yellow skill allows,
 * not the shape to ship.
 */
export async function settleVerdictOnYellow(
  allocation: Allocation,
  verdictId: string,
): Promise<void> {
  const wsURL = process.env.YELLOW_WS_URL?.trim() || "wss://nitronode-sandbox.yellow.org/v1/ws";
  const asset = process.env.YELLOW_ASSET?.trim();
  const chainId = process.env.YELLOW_CHAIN_ID?.trim();
  const rpcURL = process.env.YELLOW_RPC_URL?.trim();
  const keys = [
    process.env.YELLOW_KEY_CLIENT?.trim(),
    process.env.YELLOW_KEY_RESEARCHER?.trim(),
    process.env.YELLOW_KEY_EDITOR?.trim(),
  ];
  if (!asset || !chainId || !rpcURL || keys.some((key) => !key)) {
    throw new Error(
      "Yellow sandbox is not configured. Set YELLOW_ASSET, YELLOW_CHAIN_ID, YELLOW_RPC_URL, and the three YELLOW_KEY_* values.",
    );
  }

  let sdk: {
    Client: { create: (...args: unknown[]) => Promise<YellowClient> };
    createSigners: (key: string) => { stateSigner: unknown; txSigner: unknown };
    withBlockchainRPC: (chainId: bigint, rpcURL: string) => unknown;
    AppSessionWalletSignerV1: new (signer: unknown) => AppSigner;
    EthereumMsgSigner: new (key: string) => unknown;
    packCreateAppSessionRequestV1: (definition: unknown, data: string) => string;
    packAppStateUpdateV1: (update: unknown) => string;
    AppStateUpdateIntent: { Deposit: number; Operate: number; Close: number };
  };
  let Decimal: new (value: number) => { isZero(): boolean };
  try {
    sdk = (await import("@yellow-org/sdk")) as typeof sdk;
    ({ Decimal } = (await import("decimal.js")) as { Decimal: typeof Decimal });
  } catch {
    throw new Error(
      "Install @yellow-org/sdk and decimal.js before settling on a Yellow node.",
    );
  }

  const rpc = sdk.withBlockchainRPC(BigInt(chainId), rpcURL);
  const seats = [];
  for (const key of keys) {
    const signers = sdk.createSigners(key as string);
    const connection = await sdk.Client.create(wsURL, signers.stateSigner, signers.txSigner, rpc);
    seats.push({
      connection,
      address: connection.getUserAddress(),
      appSigner: new sdk.AppSessionWalletSignerV1(new sdk.EthereumMsgSigner(key as string)),
    });
  }

  const [clientSeat, researcherSeat, editorSeat] = seats;
  if (!clientSeat || !researcherSeat || !editorSeat) {
    throw new Error("Expected three Yellow seats.");
  }

  try {
    const balances = await clientSeat.connection.getBalances(clientSeat.address);
    const balance = balances.find((entry) => entry.asset === asset);
    const have = balance ? Number(balance.amount.toString()) : 0;
    const pool = allocation.client + allocation.researcher + allocation.editor;
    if (have < pool) {
      throw new Error(
        `Client Yellow balance for ${asset} is ${have}. The deposit needs ${pool}. Fund the account, then run this again. This repo does not fund accounts.`,
      );
    }

    const appId = `yellow-court-${Date.now().toString(36)}`.slice(0, 66);
    await clientSeat.connection.registerApp(
      appId,
      JSON.stringify({ name: "Yellow Court" }),
      true,
    );

    const definition = {
      applicationId: appId,
      participants: seats.map((seat) => ({ walletAddress: seat.address, signatureWeight: 1 })),
      quorum: 3,
      nonce: BigInt(Date.now()) * 1_000_000n,
    };
    const sessionData = JSON.stringify({ term: "sign only the GenLayer verdict" });
    const createPayload = sdk.packCreateAppSessionRequestV1(definition, sessionData);
    const createSigs = await Promise.all(seats.map((seat) => seat.appSigner.signMessage(createPayload)));
    const created = await clientSeat.connection.createAppSession(definition, sessionData, createSigs);

    const readVersion = async () => {
      const { sessions } = await clientSeat.connection.getAppSessions({
        appSessionId: created.appSessionId,
      });
      const session = sessions[0];
      if (!session) throw new Error("Yellow did not return the session.");
      return session.version;
    };

    const units = (value: number) => new Decimal(value);
    const deposit = {
      appSessionId: created.appSessionId,
      intent: sdk.AppStateUpdateIntent.Deposit,
      version: (await readVersion()) + 1n,
      allocations: [{ participant: clientSeat.address, asset, amount: units(pool) }],
      sessionData: JSON.stringify({ intent: "fund" }),
    };
    const depositPayload = sdk.packAppStateUpdateV1(deposit);
    const depositSigs = await Promise.all(seats.map((seat) => seat.appSigner.signMessage(depositPayload)));
    await clientSeat.connection.submitAppSessionDeposit(deposit, depositSigs, asset, units(pool));

    const operate = {
      appSessionId: created.appSessionId,
      intent: sdk.AppStateUpdateIntent.Operate,
      version: (await readVersion()) + 1n,
      allocations: [
        { participant: clientSeat.address, asset, amount: units(allocation.client) },
        { participant: researcherSeat.address, asset, amount: units(allocation.researcher) },
        { participant: editorSeat.address, asset, amount: units(allocation.editor) },
      ].filter((entry) => !entry.amount.isZero()),
      sessionData: JSON.stringify({ intent: "apply-verdict", verdictId }),
    };
    const operatePayload = sdk.packAppStateUpdateV1(operate);
    const operateSigs = await Promise.all(seats.map((seat) => seat.appSigner.signMessage(operatePayload)));
    await clientSeat.connection.submitAppState(operate, operateSigs);

    const { sessions } = await clientSeat.connection.getAppSessions({
      appSessionId: created.appSessionId,
    });
    const current = sessions[0];
    if (!current) throw new Error("Yellow lost the session before close.");
    const close = {
      appSessionId: created.appSessionId,
      intent: sdk.AppStateUpdateIntent.Close,
      version: current.version + 1n,
      allocations: current.allocations,
      sessionData: JSON.stringify({ intent: "close", verdictId }),
    };
    const closePayload = sdk.packAppStateUpdateV1(close);
    const closeSigs = await Promise.all(seats.map((seat) => seat.appSigner.signMessage(closePayload)));
    await clientSeat.connection.submitAppState(close, closeSigs);
  } finally {
    await Promise.all(seats.map((seat) => seat.connection.close()));
  }
}

const STUDIO_CHAIN = "0xF22F";
const SNAP_METHODS = new Set(["wallet_getSnaps", "wallet_requestSnaps", "wallet_invokeSnap"]);

function tolerantProvider(ethereum) {
  return new Proxy(ethereum, {
    get(target, prop) {
      if (prop === "request") {
        return async (args) => {
          if (args && SNAP_METHODS.has(args.method)) return {};
          const cleaned = cleanWalletRequest(args);
          try {
            return await target.request(cleaned);
          } catch (error) {
            const message = String(error?.message || error || "");
            if (/wallet_getSnaps|wallet_requestSnaps|wallet_invokeSnap/.test(message)) return {};
            throw error;
          }
        };
      }
      const value = target[prop];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function cleanWalletRequest(args) {
  if (!args || args.method !== "eth_sendTransaction" || !args.params?.[0]) return args;
  const tx = { ...args.params[0] };
  delete tx.chainId;
  delete tx.type;
  delete tx.nonce;
  if (tx.value === "0x0" || tx.value === "0x" || tx.value === "0x00") delete tx.value;
  return { ...args, params: [tx] };
}

function declined(error) {
  const message = String(error?.message || error || "");
  return error?.code === 4001 || /user rejected|user denied|rejected the request/i.test(message);
}

async function ensureStudionet(ethereum) {
  const current = await ethereum.request({ method: "eth_chainId" });
  if (String(current).toLowerCase() === STUDIO_CHAIN.toLowerCase()) return;
  try {
    await ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: STUDIO_CHAIN }],
    });
  } catch (error) {
    if (error?.code !== 4902 && error?.code !== -32603) throw error;
    await ethereum.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: STUDIO_CHAIN,
          chainName: "GenLayer Studionet",
          nativeCurrency: { name: "GEN", symbol: "GEN", decimals: 18 },
          rpcUrls: ["https://studio.genlayer.com/api"],
          blockExplorerUrls: ["https://explorer-studio.genlayer.com"],
        },
      ],
    });
  }
}

function asBigint(value) {
  if (typeof value === "bigint") return value;
  return BigInt(value);
}

function distributionFromPreset(raw) {
  const rotations = Array.isArray(raw.rotations) ? raw.rotations.map(asBigint) : [0n];
  return {
    leaderTimeunitsAllocation: asBigint(raw.leaderTimeunitsAllocation ?? 0),
    validatorTimeunitsAllocation: asBigint(raw.validatorTimeunitsAllocation ?? 0),
    appealRounds: asBigint(raw.appealRounds ?? 0),
    executionBudgetPerRound: asBigint(raw.executionBudgetPerRound ?? 0),
    executionConsumed: asBigint(raw.executionConsumed ?? 0),
    totalMessageFees: asBigint(raw.totalMessageFees ?? 0),
    rotations,
    maxPriceGenPerTimeUnit: asBigint(raw.maxPriceGenPerTimeUnit ?? 0),
    storageFeeMaxGasPrice: asBigint(raw.storageFeeMaxGasPrice ?? 0),
    receiptFeeMaxGasPrice: asBigint(raw.receiptFeeMaxGasPrice ?? 0),
  };
}

const ALREADY_DONE = /already open|already filed|already judged/i;

async function buildFees(client) {
  const config = await client.request({ method: "sim_getFeeConfig", params: [] });
  const preset = config?.defaultFees;
  if (!preset?.distribution || preset.feeValue === undefined) {
    throw new Error("Studio did not return a default fee.");
  }
  return {
    distribution: distributionFromPreset(preset.distribution),
    feeValue: asBigint(preset.feeValue),
  };
}

function scaleBudget(fees, times) {
  if (times <= 1) return fees;
  const extra = fees.distribution.executionBudgetPerRound * BigInt(times - 1);
  return {
    distribution: {
      ...fees.distribution,
      executionBudgetPerRound: fees.distribution.executionBudgetPerRound * BigInt(times),
    },
    feeValue: fees.feeValue + extra,
  };
}

function feeText(feeValue) {
  const whole = feeValue / 10n ** 18n;
  const frac = (feeValue % 10n ** 18n).toString().padStart(18, "0").slice(0, 6);
  return `${whole}.${frac}`;
}

async function alreadyRecorded(client, tx, fees) {
  if (typeof client.simulateWriteContract !== "function") return false;
  try {
    const result = await client.simulateWriteContract({ ...tx, fees });
    const text = typeof result === "string" ? result : JSON.stringify(result ?? "");
    return ALREADY_DONE.test(text);
  } catch (error) {
    return ALREADY_DONE.test(String(error?.message || error));
  }
}

function decodeB64(value) {
  if (!value) return "";
  try {
    const binary = atob(value);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

async function completedSteps(contract) {
  const done = new Set();
  try {
    const response = await fetch(`https://explorer-studio.genlayer.com/api/address/${contract}`);
    if (!response.ok) return done;
    const body = await response.json();
    for (const tx of body.transactions || []) {
      const receipt = tx.consensus_data?.leader_receipt;
      const result = Array.isArray(receipt) ? decodeB64(receipt[0]?.result) : "";
      if (result.includes("exit_code")) continue;
      const call = decodeB64(tx.data?.calldata);
      for (const name of ["open_case", "submit_delivery", "submit_editor_note", "submit_dispute", "judge"]) {
        if (call.includes(name)) done.add(name);
      }
    }
  } catch {
    return done;
  }
  return done;
}

async function writeStep(client, isSuccessful, tx, label, onStatus, options = {}) {
  onStatus(`${label}: building the Studionet fee.`);
  const fees = scaleBudget(await buildFees(client), options.budgetTimes || 1);
  const attempts = options.attempts || 1;
  if (await alreadyRecorded(client, tx, fees)) {
    onStatus(`${label}: already on GenLayer. Continuing.`);
    return;
  }
  let lastDetail = "unknown";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    onStatus(`${label}: confirm in OKX. Fee is about ${feeText(fees.feeValue)} GEN.`);
    let hash;
    try {
      hash = await client.writeContract({ ...tx, fees });
    } catch (error) {
      if (declined(error)) throw new Error(`${label}: wallet confirmation was declined.`);
      const message = error?.message || String(error);
      if (ALREADY_DONE.test(message)) return;
      throw new Error(`${label}: ${message}`);
    }
    onStatus(`${label}: waiting for GenLayer. Leave this tab open.`);
    const transaction = await client.waitForFinalization({
      hash,
      retries: options.retries || 40,
      interval: options.interval || 3000,
    });
    if (isSuccessful(transaction)) return;
    const detail = `${transaction.statusName || "unknown"} / ${transaction.txExecutionResultName || "unknown"}`;
    const body = JSON.stringify(transaction);
    if (ALREADY_DONE.test(detail) || ALREADY_DONE.test(body)) return;
    lastDetail = detail;
    if (attempt < attempts) {
      onStatus(`${label}: the model returned a blank answer. Confirm the next OKX prompt.`);
    }
  }
  throw new Error(`${label} did not succeed (${lastDetail}). The jury model returned a blank answer.`);
}

function parseVerdict(payload) {
  if (!payload) return null;
  const data = typeof payload === "string" ? JSON.parse(payload) : payload;
  if (!data || data.client_units === undefined) return null;
  return {
    reasoning: String(data.reasoning || ""),
    client: Number(data.client_units),
    researcher: Number(data.researcher_units),
    editor: Number(data.editor_units),
  };
}

export async function judgeWithWallet(config, onStatus) {
  const ethereum = window.ethereum;
  if (!ethereum) {
    throw new Error("Open this page in the browser where OKX Wallet is installed. The key stays in the wallet.");
  }
  if (!config.contract) throw new Error("The contract address is missing.");

  const originalRequest = ethereum.request.bind(ethereum);
  ethereum.request = async (args) => {
    if (args && SNAP_METHODS.has(args.method)) return {};
    try {
      return await originalRequest(args);
    } catch (error) {
      const message = String(error?.message || error || "");
      if (/wallet_getSnaps|wallet_requestSnaps|wallet_invokeSnap/.test(message)) return {};
      throw error;
    }
  };
  const provider = tolerantProvider(ethereum);
  onStatus("Choose the 0xf3d4CE account in your wallet.");
  const accounts = await provider.request({ method: "eth_requestAccounts" });
  const account = accounts?.[0];
  if (!account || !account.toLowerCase().startsWith(config.deployerPrefix)) {
    throw new Error(`Switch your wallet to the account that starts with 0xf3d4CE. Connected: ${account || "none"}.`);
  }

  await ensureStudionet(provider);
  onStatus("Loading the GenLayer client.");
  const sdk = await import("https://esm.sh/genlayer-js@2.2.0");
  const { studionet } = await import("https://esm.sh/genlayer-js@2.2.0/chains");
  const client = sdk.createClient({
    chain: studionet,
    account,
    provider,
  });

  const address = config.contract;
  const existing = parseVerdict(
    await client.readContract({ address, functionName: "get_verdict", args: [] }),
  );
  if (existing) return existing;

  const steps = [
    ["open_case", [config.agreement, config.pool]],
    ["submit_delivery", [config.memo]],
    ["submit_editor_note", [config.editorNote]],
    ["submit_dispute", [config.dispute]],
    ["judge", []],
  ];
  const done = await completedSteps(address);
  for (let index = 0; index < steps.length; index += 1) {
    const [functionName, args] = steps[index];
    const label = `${index + 1}/5 ${functionName}`;
    if (done.has(functionName)) {
      onStatus(`${label}: already on GenLayer. Continuing.`);
      continue;
    }
    await writeStep(
      client,
      sdk.isSuccessful,
      { address, functionName, args },
      label,
      onStatus,
      functionName === "judge" ? { budgetTimes: 20, retries: 120, interval: 5000, attempts: 3 } : {},
    );
  }

  onStatus("Reading the verdict.");
  const verdict = parseVerdict(
    await client.readContract({ address, functionName: "get_verdict", args: [] }),
  );
  if (!verdict) throw new Error("GenLayer stored no verdict.");
  return verdict;
}

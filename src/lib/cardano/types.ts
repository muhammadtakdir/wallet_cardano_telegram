/**
 * Cardano Network Types
 */
export type CardanoNetwork = "mainnet" | "preprod" | "preview";

/**
 * Normalize network string to a supported CardanoNetwork
 */
export const normalizeCardanoNetwork = (network?: string): CardanoNetwork => {
  if (network === "mainnet" || network === "preprod" || network === "preview") {
    return network;
  }
  return "preview";
};

/**
 * Get current network from storage or environment
 */
export const getCurrentNetwork = (): CardanoNetwork => {
  // First check localStorage for user preference
  if (typeof window !== "undefined") {
    const storedNetwork = localStorage.getItem("cardano_network");
    if (storedNetwork === "mainnet" || storedNetwork === "preprod" || storedNetwork === "preview") {
      return storedNetwork;
    }
  }
  
  // Fall back to environment variable
  const network = process.env.NEXT_PUBLIC_CARDANO_NETWORK;
  if (network === "mainnet" || network === "preprod" || network === "preview") {
    return network;
  }
  return "preview"; // Default to preview for development
};

const cleanEnv = (val?: string): string =>
  (val || "").trim().replace(/^(['"])([\s\S]*)\1$/, "$2").trim();

/**
 * Get Blockfrost/Demeter URL based on network.
 * In browser environments, routes all requests through the server-side proxy
 * so API keys are never exposed in client bundles.
 */
export const getBlockfrostUrl = (network?: CardanoNetwork): string => {
  const currentNetwork = network ? normalizeCardanoNetwork(network) : getCurrentNetwork();

  if (typeof window !== "undefined") {
    return `${window.location.origin}/api/blockfrost/${currentNetwork}`;
  }

  const net = currentNetwork.toUpperCase();
  const configuredUrl = cleanEnv(
    process.env[`BLOCKFROST_API_URL_${net}`] ||
    process.env[`NEXT_PUBLIC_BLOCKFROST_API_URL_${net}`]
  );

  if (configuredUrl) {
    return configuredUrl.replace(/\/+$/, "");
  }

  const demeterKey = cleanEnv(
    process.env[`BLOCKFROST_DEMETER_KEY_${net}`] ||
    process.env[`DEMETER_API_KEY_${net}`] ||
    process.env[`NEXT_PUBLIC_BLOCKFROST_DEMETER_KEY_${net}`]
  );

  if (demeterKey) {
    return `https://cardano-${currentNetwork}.blockfrost-m1.demeter.run`;
  }

  return `https://cardano-${currentNetwork}.blockfrost.io/api/v0`;
};

/**
 * Get Blockfrost/Demeter API key for specific network.
 * In browser environments, returns a non-secret placeholder for the server proxy.
 */
export const getBlockfrostApiKey = (network?: CardanoNetwork): string => {
  if (typeof window !== "undefined") {
    return "server-proxy";
  }

  const currentNetwork = network ? normalizeCardanoNetwork(network) : getCurrentNetwork();
  const net = currentNetwork.toUpperCase();

  return cleanEnv(
    process.env[`BLOCKFROST_DEMETER_KEY_${net}`] ||
    process.env[`DEMETER_API_KEY_${net}`] ||
    process.env[`NEXT_PUBLIC_BLOCKFROST_DEMETER_KEY_${net}`] ||
    process.env[`BLOCKFROST_KEY_${net}`] ||
    process.env[`NEXT_PUBLIC_BLOCKFROST_KEY_${net}`] ||
    process.env.BLOCKFROST_API_KEY ||
    process.env.NEXT_PUBLIC_BLOCKFROST_API_KEY ||
    ""
  );
};

/**
 * Get authentication headers for Blockfrost/Demeter requests.
 */
export const getBlockfrostHeaders = (network?: CardanoNetwork): Record<string, string> => {
  if (typeof window !== "undefined") {
    return { project_id: "server-proxy" };
  }

  const resolvedNetwork = network ? normalizeCardanoNetwork(network) : getCurrentNetwork();
  const key = getBlockfrostApiKey(resolvedNetwork);
  const url = getBlockfrostUrl(resolvedNetwork);

  if (!key) {
    return {};
  }

  if (
    url.includes("demeter.run") ||
    url.includes("dmtr.host") ||
    key.startsWith("dmtr_") ||
    key.startsWith("blockfrost1")
  ) {
    return {
      "dmtr-api-key": key,
      project_id: key,
    };
  }

  return { project_id: key };
};

/**
 * Wallet type definitions
 */
export interface WalletAsset {
  unit: string;
  quantity: string;
  fingerprint?: string;
  policyId?: string;
  assetName?: string;
  metadata?: AssetMetadata;
}

export interface AssetMetadata {
  name?: string;
  description?: string;
  ticker?: string;
  decimals?: number;
  logo?: string;
}

export interface TransactionInfo {
  hash: string;
  blockHeight?: number;
  blockTime?: number;
  slot?: number;
  index?: number;
  fees?: string;
  deposit?: string;
  size?: number;
  inputs?: TransactionUTxO[];
  outputs?: TransactionUTxO[];
  direction?: "incoming" | "outgoing" | "self";
  amount?: string; // Net ADA change
}

export interface TransactionUTxO {
  address: string;
  amount: WalletAsset[];
  txHash?: string;
  outputIndex?: number;
}

export interface WalletBalance {
  lovelace: string;
  ada: string;
  assets: WalletAsset[];
}

/**
 * Format lovelace to ADA string
 */
export const lovelaceToAda = (lovelace: string | number): string => {
  try {
    const value = typeof lovelace === "string" ? BigInt(lovelace || "0") : BigInt(lovelace || 0);
    const ada = Number(value) / 1_000_000;
    // Use fixed format to avoid locale issues
    return ada.toFixed(6);
  } catch (error) {
    console.warn("Error converting lovelace to ADA:", error);
    return "0.000000";
  }
};

/**
 * Format ADA to lovelace string
 */
export const adaToLovelace = (ada: string | number): string => {
  const value = typeof ada === "string" ? parseFloat(ada) : ada;
  return Math.floor(value * 1_000_000).toString();
};

/**
 * Shorten address for display
 */
export const shortenAddress = (address: string, chars: number = 8): string => {
  if (!address || typeof address !== "string") return "";
  if (address.length <= chars * 2 + 3) return address;
  return `${address.slice(0, chars)}...${address.slice(-chars)}`;
};

/**
 * Format timestamp to readable date
 */
export const formatTimestamp = (timestamp: number): string => {
  try {
    if (!timestamp || typeof timestamp !== "number") return "";
    return new Date(timestamp * 1000).toLocaleDateString();
  } catch (error) {
    return "";
  }
};

/**
 * Validate Cardano address format
 */
export const isValidCardanoAddress = (address: string): boolean => {
  // Basic validation - Cardano addresses start with addr (mainnet) or addr_test (testnet)
  if (!address) return false;
  
  const mainnetPrefix = address.startsWith("addr1");
  const testnetPrefix = address.startsWith("addr_test1");
  
  // Check length (Shelley addresses are typically 58-116 characters in bech32)
  const validLength = address.length >= 58 && address.length <= 120;
  
  return (mainnetPrefix || testnetPrefix) && validLength;
};

/**
 * Minimum ADA for UTxO
 */
export const MIN_ADA_UTXO = "1000000"; // 1 ADA in lovelace

/**
 * Check if amount meets minimum UTxO requirement
 */
export const meetsMinUtxo = (lovelace: string): boolean => {
  return BigInt(lovelace) >= BigInt(MIN_ADA_UTXO);
};

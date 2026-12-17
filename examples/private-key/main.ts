import { AutonomiClient } from "@withautonomi/ant-browser-sdk";
import { createEthersPaymentProvider } from "@withautonomi/ant-browser-sdk/ethers";
import "../shared/style.css";
import { createLogger, element } from "../shared/ui.js";

const bootstrap = element<HTMLInputElement>("bootstrap");
const paymentRpc = element<HTMLInputElement>("payment-rpc");
const privateKey = element<HTMLInputElement>("private-key");
const fileInput = element<HTMLInputElement>("file");
const connection = element<HTMLOutputElement>("connection");
const result = element<HTMLOutputElement>("result");
const connectButton = element<HTMLButtonElement>("connect");
const uploadButton = element<HTMLButtonElement>("upload");
const { write, writeError } = createLogger(element<HTMLPreElement>("log"));

let client: AutonomiClient | undefined;

connectButton.addEventListener("click", async () => {
  connectButton.disabled = true;
  try {
    client?.close();
    client = await AutonomiClient.connect(bootstrap.value.trim(), {
      onProgress: ({ operation, message }) => write(`[${operation}] ${message}`),
    });
    connection.value = `Connected to ${client.connection.bootstrap.peerId.slice(0, 16)}…`;
    uploadButton.disabled = false;
  } catch (error) {
    client = undefined;
    connection.value = "Connection failed";
    uploadButton.disabled = true;
    writeError(error);
  } finally {
    connectButton.disabled = false;
  }
});

uploadButton.addEventListener("click", async () => {
  const files = Array.from(fileInput.files ?? []);
  const key = privateKey.value.trim();
  if (!client || !files.length || !key) {
    write("Connect, choose files, and enter a disposable funded private key.");
    return;
  }
  uploadButton.disabled = true;
  result.value = "";
  try {
    const payment = createEthersPaymentProvider({ privateKey: key, rpcUrl: paymentRpc.value.trim() });
    const uploaded = files.length === 1
      ? [(await client.upload(files[0]!, { payment })).file]
      : (await client.uploadBatch(files, { payment })).files;
    result.value = uploaded.map(file => `${file.name} (${file.address})`).join(", ");
  } catch (error) {
    writeError(error);
  } finally {
    uploadButton.disabled = false;
  }
});

window.addEventListener("beforeunload", () => client?.close());

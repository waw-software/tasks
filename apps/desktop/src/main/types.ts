import type * as fsPromises from "node:fs/promises";
import type { ConnectReply } from "@waw/api-contract/connect";
import type {
	DeviceRequestInit,
	PlatformFetch,
	QuickAddConnection,
	RequestFn as SharedRequestFn,
	Transport as SharedTransport,
} from "@waw/api-contract/connection";

export type {
	CredentialStore,
	Failure,
	StoredConnection,
	StoreRead,
} from "@waw/api-contract/connection";

/** The parts of Electron's safeStorage the store uses. */
export type SafeStorageLike = {
	isEncryptionAvailable(): boolean;
	getSelectedStorageBackend(): string;
	encryptString(plain: string): Buffer;
	decryptString(encrypted: Buffer): string;
};
export type SecretBox = {
	/** False when nothing may be saved: no encryption, or Linux basic_text. */
	isSecure(): boolean;
	encryptString(plain: string): Buffer;
	decryptString(encrypted: Buffer): string;
};
export type StoreFs = Pick<
	typeof fsPromises,
	"readFile" | "open" | "rename" | "rm"
>;

export type RequestInitLike = DeviceRequestInit<AbortSignal>;
export type HttpReply = ConnectReply;
/** What exchanges call; assignable to ConnectFetch<AbortSignal>. */
export type RequestFn = SharedRequestFn<AbortSignal>;
/** The platform fetch main passes in (Electron net.fetch). */
export type DesktopFetch = PlatformFetch<AbortSignal>;
export type Transport = SharedTransport<AbortSignal>;
export type DesktopConnection = QuickAddConnection;

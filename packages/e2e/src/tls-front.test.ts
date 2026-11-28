import { describe, expect, it } from "vitest";
import { spkiHash } from "../tests/support/tls-front.ts";

// A throwaway certificate whose private key was never kept. The expected hash
// is openssl's own: x509 -pubkey | pkey -pubin -outform der | dgst -sha256.
const CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIIC6DCCAdCgAwIBAgIUbDavekAC6rsN69SlIL6X3WmjzNMwDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJbG9jYWxob3N0MB4XDTI2MTEyODE5Mjc1NloXDTI2MTEy
OTE5Mjc1NlowFDESMBAGA1UEAwwJbG9jYWxob3N0MIIBIjANBgkqhkiG9w0BAQEF
AAOCAQ8AMIIBCgKCAQEA3b6SzJp8ear79B5UTrvUuwcv9eHr2VEgoBqas7NRrtwu
ASVAwNxRgx0abrGq2A5rs6KlXgxDfo4lf2GIel3c/cxGppeIH1nnHGk0/RKgPSGT
9UEeEQxFUuwIB/aZwAoKVeAiA4U6JfpQQXac3IJxb1x889bE3clVh9162SgggB2b
h796BlKKdOBfnQENBp85+yQSKNCQedi5tfTKGv/Y67NEALYHmc7/ezLw+yyRtnXS
tDexwMLmnbfi7YbVxIr96xm5cyTvKhv+upqZzFaEJAGKcDqtR+MriKrSPBXby2En
lRz2DJis2K9JDtlEixedMM6HqG/zlV94N3yDtfo/+wIDAQABozIwMDAdBgNVHQ4E
FgQULr56nkwJDwWge/9iyUCPhwUhAaQwDwYDVR0TAQH/BAUwAwEB/zANBgkqhkiG
9w0BAQsFAAOCAQEAHjlB07r+d/zGvn68vkjLuJ6l+RWke8orIMBHECpSraFequnt
OR80HFmBNl4IbgZNluw3xXsUtfcZOVeStxgw87Wy7hdJ35YuyPTrtzrY6OPAioMY
jYvhYInD9O3oFSMkOl47pOvZovVOhNiMludGevL9E7AXfZOq5S/bMjTNvo1pXLea
TOu5FAmwTEFowDKzSI9mmjrHK8KswLG1VErUo1H2cjuJn7Msg1mnzJyULHGQNlsD
kFdRAMg6Yd7zKVDMimgH9MDUDB3jQ7ODwKE5ohYFuzf9fQfNOugD3EvtXS+T8zCw
DUhQr3d7WXUHnMBqVOk9PgmqJwBrmFyhEkrZKQ==
-----END CERTIFICATE-----
`;

describe("spkiHash", () => {
	it("E8 is the base64 SHA-256 of the certificate's public key info", () => {
		expect(spkiHash(CERTIFICATE)).toBe(
			"GmaCBqA1EVLOQqPRKtQaN3lFTbxzUusfK5+fTea3UeI=",
		);
	});
});

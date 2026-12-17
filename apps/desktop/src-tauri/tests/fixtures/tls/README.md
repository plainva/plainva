# TLS test fixtures

`self-signed-cert.der` and `self-signed-key.pk8.der` are a throwaway P-256
certificate and its PKCS#8 key, made for the handshake tests of
`tls_config_for` in `src/mail_imap.rs` and used nowhere else. The certificate
is self-signed (no CA vouches for it), names `imap.example.test` and
`127.0.0.1`, and runs until 2126. The key protects nothing.

Made with:

    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
      -days 36500 -subj "/CN=imap.example.test" \
      -addext "subjectAltName=DNS:imap.example.test,IP:127.0.0.1" \
      -addext "basicConstraints=critical,CA:FALSE" \
      -addext "keyUsage=critical,digitalSignature" \
      -addext "extendedKeyUsage=serverAuth" \
      -keyout key.pem -outform DER -out self-signed-cert.der
    openssl pkcs8 -topk8 -nocrypt -in key.pem -outform DER -out self-signed-key.pk8.der

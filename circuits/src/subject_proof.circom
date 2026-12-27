pragma circom 2.1.6;

include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/poseidon.circom";
include "@zk-email/circuits/email-verifier.circom";
include "@zk-email/circuits/helpers/email-nullifier.circom";
include "@zk-email/circuits/utils/array.circom";
include "@zk-email/circuits/utils/bytes.circom";

/// Extracts the whole value of one header from a DKIM header in "relaxed" form.
/// NAME is CRLF + the lowercase header name + ":".
///
/// In that form a line break only appears between headers, so matching CRLF +
/// name can only land on a real header, never on text that a sender or a
/// claimant placed inside another field.
template HeaderValue(maxHeader, maxValue, NAME, NAME_LEN) {
    var WINDOW = NAME_LEN + maxValue + 2;

    signal input header[maxHeader];
    signal input index;  // position of the name in the header
    signal input length; // length of its value
    signal output value[maxValue]; // zero padded

    // A virtual CRLF in front lets it be the first signed header.
    signal extended[maxHeader + 2];
    extended[0] <== 13;
    extended[1] <== 10;
    for (var i = 0; i < maxHeader; i++) {
        extended[i + 2] <== header[i];
    }

    signal window[WINDOW] <== VarShiftLeft(maxHeader + 2, WINDOW)(extended, index);
    for (var i = 0; i < NAME_LEN; i++) {
        window[i] === NAME[i];
    }

    // isEnd marks the position right after the value. Exactly one must be set,
    // which also bounds length to [0, maxValue].
    signal isEnd[maxValue + 1];
    signal isCR[maxValue];
    var seen = 0;
    for (var i = 0; i <= maxValue; i++) {
        isEnd[i] <== IsEqual()([length, i]);
        isEnd[i] * (window[NAME_LEN + i] - 13) === 0;
        isEnd[i] * (window[NAME_LEN + i + 1] - 10) === 0;
        seen += isEnd[i];
        if (i < maxValue) {
            // Before the end: keep the byte and forbid a CR, so the value
            // cannot run into the next header.
            isCR[i] <== IsEqual()([window[NAME_LEN + i], 13]);
            (1 - seen) * isCR[i] === 0;
            value[i] <== (1 - seen) * window[NAME_LEN + i];
        }
    }
    seen === 1;
}

/// Extracts the address from a From value: `Name <address>` or just `address`.
///
/// The address must close the line. In `"x <a@x.com>" <b@y.com>` only b@y.com
/// can be extracted, so a display name cannot pass as the sender.
template SenderAddress(maxValue, maxAddress) {
    signal input value[maxValue]; // zero padded
    signal input start;  // position of the address in the value
    signal input length; // length of the address
    signal input angled; // 1 for `Name <address>`
    signal output address[maxAddress]; // zero padded

    angled * (angled - 1) === 0;

    // One zero in front stands for "start of the line", zeros after the value
    // for "end of the line".
    var EXTENDED = maxValue + 4;
    signal extended[EXTENDED];
    extended[0] <== 0;
    for (var i = 0; i < maxValue; i++) {
        extended[i + 1] <== value[i];
    }
    for (var i = maxValue + 1; i < EXTENDED; i++) {
        extended[i] <== 0;
    }

    signal window[maxAddress + 3] <== VarShiftLeft(EXTENDED, maxAddress + 3)(extended, start);
    window[0] === 60 * angled; // "<"

    signal isEnd[maxAddress + 1];
    var seen = 0;
    for (var i = 0; i <= maxAddress; i++) {
        isEnd[i] <== IsEqual()([length, i]);
        isEnd[i] * (window[i + 1] - 62 * angled) === 0; // ">" or end of the line
        isEnd[i] * window[i + 2] === 0;                 // end of the line
        seen += isEnd[i];
        if (i < maxAddress) {
            address[i] <== (1 - seen) * window[i + 1];
        }
    }
    seen === 1;
}

/// Turns A-Z into a-z. People do not type an address with the capitals that its
/// mail server uses.
template Lowercase(LENGTH) {
    signal input in[LENGTH]; // bytes
    signal output out[LENGTH];
    signal fromA[LENGTH];
    signal toZ[LENGTH];
    signal isUpper[LENGTH];
    for (var i = 0; i < LENGTH; i++) {
        fromA[i] <== GreaterEqThan(8)([in[i], 65]);
        toZ[i] <== LessEqThan(8)([in[i], 90]);
        isUpper[i] <== fromA[i] * toZ[i];
        out[i] <== in[i] + 32 * isUpper[i];
    }
}

/// "Someone who knows this code has an email from this signer with this Subject
/// and this date, and presents it for this claimant."
///
/// The signer is the sender's address and the DKIM key that signed. Signer and
/// Subject come out as fingerprints: hashes with a secret code, so nobody can
/// find them by trying addresses. The Subject comes out in the open only when
/// `reveal` says so, for the emails whose subject is public: the one in which a
/// receiver names their wallet and the approvals of Trustless Work.
///
/// Public signals, in order: nullifier, signer, subjectHash, subject chunks,
/// date chunks, claimant, reveal.
template SubjectProof(maxHeader, maxSubject, maxFrom, maxAddress, maxDate, n, k) {
    signal input emailHeader[maxHeader];
    signal input emailHeaderLength;
    signal input pubkey[k];
    signal input signature[k];
    signal input subjectIndex;
    signal input subjectLength;
    signal input fromIndex;
    signal input fromLength;
    signal input addressStart;
    signal input addressLength;
    signal input addressAngled;
    signal input dateIndex;
    signal input dateLength;
    signal input code;
    signal input claimant;
    signal input reveal;

    var SUBJECT_CHUNKS = computeIntChunkLength(maxSubject);
    var ADDRESS_CHUNKS = computeIntChunkLength(maxAddress);
    signal output nullifier;
    signal output signer;
    signal output subjectHash;            // zero when the Subject is revealed
    signal output subject[SUBJECT_CHUNKS]; // zeros when it is not
    signal output date[computeIntChunkLength(maxDate)];

    // Header only: the body is neither read nor checked.
    component email = EmailVerifier(maxHeader, 64, n, k, 1, 0, 0, 0);
    email.emailHeader <== emailHeader;
    email.emailHeaderLength <== emailHeaderLength;
    email.pubkey <== pubkey;
    email.signature <== signature;

    nullifier <== EmailNullifier(n, k)(signature);

    var SUBJECT[10] = [13, 10, 115, 117, 98, 106, 101, 99, 116, 58]; // \r\nsubject:
    signal subjectValue[maxSubject] <== HeaderValue(maxHeader, maxSubject, SUBJECT, 10)(emailHeader, subjectIndex, subjectLength);
    signal subjectChunks[SUBJECT_CHUNKS] <== PackBytes(maxSubject)(subjectValue);
    component subjectHasher = Poseidon(SUBJECT_CHUNKS + 1);
    reveal * (reveal - 1) === 0;
    for (var i = 0; i < SUBJECT_CHUNKS; i++) {
        subjectHasher.inputs[i] <== subjectChunks[i];
        subject[i] <== reveal * subjectChunks[i];
    }
    subjectHasher.inputs[SUBJECT_CHUNKS] <== code;
    subjectHash <== (1 - reveal) * subjectHasher.out;

    var FROM[7] = [13, 10, 102, 114, 111, 109, 58]; // \r\nfrom:
    signal fromValue[maxFrom] <== HeaderValue(maxHeader, maxFrom, FROM, 7)(emailHeader, fromIndex, fromLength);
    signal address[maxAddress] <== SenderAddress(maxFrom, maxAddress)(fromValue, addressStart, addressLength, addressAngled);
    signal addressChunks[ADDRESS_CHUNKS] <== PackBytes(maxAddress)(Lowercase(maxAddress)(address));
    component signerHasher = Poseidon(ADDRESS_CHUNKS + 2);
    for (var i = 0; i < ADDRESS_CHUNKS; i++) {
        signerHasher.inputs[i] <== addressChunks[i];
    }
    signerHasher.inputs[ADDRESS_CHUNKS] <== email.pubkeyHash;
    signerHasher.inputs[ADDRESS_CHUNKS + 1] <== code;
    signer <== signerHasher.out;

    var DATE[7] = [13, 10, 100, 97, 116, 101, 58]; // \r\ndate:
    signal dateValue[maxDate] <== HeaderValue(maxHeader, maxDate, DATE, 7)(emailHeader, dateIndex, dateLength);
    date <== PackBytes(maxDate)(dateValue);

    // Binds the proof to one claimant, so a copied proof is useless to others.
    signal claimantSquare <== claimant * claimant;
}

// The sizes are repeated in lib/email.ts and the contract.
component main { public [claimant, reveal] } = SubjectProof(1024, 124, 186, 93, 62, 121, 17);

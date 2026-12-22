pragma circom 2.1.6;

include "circomlib/circuits/comparators.circom";
include "@zk-email/circuits/email-verifier.circom";
include "@zk-email/circuits/helpers/email-nullifier.circom";
include "@zk-email/circuits/utils/array.circom";
include "@zk-email/circuits/utils/bytes.circom";

/// Extracts the whole Subject value from a DKIM header in "relaxed" form.
///
/// In that form a line break only appears between headers, so matching
/// CRLF + "subject:" can only land on the real Subject header, never on text
/// that a sender or a claimant placed inside another field.
template SubjectLine(maxHeader, maxSubject) {
    var PREFIX_LEN = 10;
    var PREFIX[10] = [13, 10, 115, 117, 98, 106, 101, 99, 116, 58]; // \r\nsubject:
    var WINDOW = PREFIX_LEN + maxSubject + 2;

    signal input header[maxHeader];
    signal input subjectIndex;  // position of "subject:" in the header
    signal input subjectLength; // length of its value
    signal output subject[maxSubject]; // zero padded

    // A virtual CRLF in front lets Subject be the first signed header.
    signal extended[maxHeader + 2];
    extended[0] <== 13;
    extended[1] <== 10;
    for (var i = 0; i < maxHeader; i++) {
        extended[i + 2] <== header[i];
    }

    signal window[WINDOW] <== VarShiftLeft(maxHeader + 2, WINDOW)(extended, subjectIndex);
    for (var i = 0; i < PREFIX_LEN; i++) {
        window[i] === PREFIX[i];
    }

    // isEnd marks the position right after the value. Exactly one must be set,
    // which also bounds subjectLength to [0, maxSubject].
    signal isEnd[maxSubject + 1];
    signal isCR[maxSubject];
    var seen = 0;
    for (var i = 0; i <= maxSubject; i++) {
        isEnd[i] <== IsEqual()([subjectLength, i]);
        isEnd[i] * (window[PREFIX_LEN + i] - 13) === 0;
        isEnd[i] * (window[PREFIX_LEN + i + 1] - 10) === 0;
        seen += isEnd[i];
        if (i < maxSubject) {
            // Before the end: reveal the byte and forbid a CR, so the value
            // cannot run into the next header.
            isCR[i] <== IsEqual()([window[PREFIX_LEN + i], 13]);
            (1 - seen) * isCR[i] === 0;
            subject[i] <== (1 - seen) * window[PREFIX_LEN + i];
        }
    }
    seen === 1;
}

/// "The holder of this DKIM key signed an email with this Subject, and this
/// claimant is the one presenting it." Nothing else about the email is revealed.
///
/// Public signals, in order: senderKeyHash, nullifier, subject chunks, claimant.
template SubjectProof(maxHeader, maxSubject, n, k) {
    signal input emailHeader[maxHeader];
    signal input emailHeaderLength;
    signal input pubkey[k];
    signal input signature[k];
    signal input subjectIndex;
    signal input subjectLength;
    signal input claimant;

    signal output senderKeyHash;
    signal output nullifier;
    signal output subject[computeIntChunkLength(maxSubject)];

    // Header only: the body is neither read nor checked.
    component email = EmailVerifier(maxHeader, 64, n, k, 1, 0, 0, 0);
    email.emailHeader <== emailHeader;
    email.emailHeaderLength <== emailHeaderLength;
    email.pubkey <== pubkey;
    email.signature <== signature;
    senderKeyHash <== email.pubkeyHash;

    nullifier <== EmailNullifier(n, k)(signature);

    signal line[maxSubject] <== SubjectLine(maxHeader, maxSubject)(emailHeader, subjectIndex, subjectLength);
    subject <== PackBytes(maxSubject)(line);

    // Binds the proof to one claimant, so a copied proof is useless to others.
    signal claimantSquare <== claimant * claimant;
}

component main { public [claimant] } = SubjectProof(640, 124, 121, 17);

pragma circom 2.1.6;

include "circomlib/circuits/comparators.circom";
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

/// "The holder of this DKIM key signed an email from this address with this
/// Subject on this date, and this claimant is the one presenting it." Nothing
/// else about the email is revealed.
///
/// Public signals, in order: senderKeyHash, nullifier, subject chunks, sender
/// chunks, date chunks, claimant.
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
    signal input claimant;

    signal output senderKeyHash;
    signal output nullifier;
    signal output subject[computeIntChunkLength(maxSubject)];
    signal output sender[computeIntChunkLength(maxAddress)];
    signal output date[computeIntChunkLength(maxDate)];

    // Header only: the body is neither read nor checked.
    component email = EmailVerifier(maxHeader, 64, n, k, 1, 0, 0, 0);
    email.emailHeader <== emailHeader;
    email.emailHeaderLength <== emailHeaderLength;
    email.pubkey <== pubkey;
    email.signature <== signature;
    senderKeyHash <== email.pubkeyHash;

    nullifier <== EmailNullifier(n, k)(signature);

    var SUBJECT[10] = [13, 10, 115, 117, 98, 106, 101, 99, 116, 58]; // \r\nsubject:
    signal subjectValue[maxSubject] <== HeaderValue(maxHeader, maxSubject, SUBJECT, 10)(emailHeader, subjectIndex, subjectLength);
    subject <== PackBytes(maxSubject)(subjectValue);

    var FROM[7] = [13, 10, 102, 114, 111, 109, 58]; // \r\nfrom:
    signal fromValue[maxFrom] <== HeaderValue(maxHeader, maxFrom, FROM, 7)(emailHeader, fromIndex, fromLength);
    signal address[maxAddress] <== SenderAddress(maxFrom, maxAddress)(fromValue, addressStart, addressLength, addressAngled);
    sender <== PackBytes(maxAddress)(address);

    var DATE[7] = [13, 10, 100, 97, 116, 101, 58]; // \r\ndate:
    signal dateValue[maxDate] <== HeaderValue(maxHeader, maxDate, DATE, 7)(emailHeader, dateIndex, dateLength);
    date <== PackBytes(maxDate)(dateValue);

    // Binds the proof to one claimant, so a copied proof is useless to others.
    signal claimantSquare <== claimant * claimant;
}

// The sizes are repeated in lib/email.ts and the contract.
component main { public [claimant] } = SubjectProof(1024, 124, 186, 93, 62, 121, 17);

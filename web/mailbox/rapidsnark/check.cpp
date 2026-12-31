// Compares the arithmetic of fields.patch with the original of rapidsnark, which
// uses GMP, on random numbers and on the ones next to the edges. The image is
// not built if one result is different.
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <gmp.h>
#include <random>
#include "fq_element.hpp"
#include "fr_element.hpp"

namespace before {
namespace q {
#include "before/fq_raw_generic.cpp"
}
namespace r {
#include "before/fr_raw_generic.cpp"
}
}
namespace after {
namespace q {
#include "after/fq_raw_generic.cpp"
}
namespace r {
#include "after/fr_raw_generic.cpp"
}
}

typedef void Operation(uint64_t *, const uint64_t *, const uint64_t *);
struct Pair { Operation *before, *after; };

static std::mt19937_64 dice(1);

/** A number below the modulus. Some are zero, small, just below it, or have a word full of ones. */
static void pick(uint64_t *number, const uint64_t *modulus)
{
    do {
        for (int i = 0; i < 4; i++) number[i] = dice();
        number[3] >>= 2;
        switch (dice() % 16) {
            case 0: memset(number, 0, 32); break;
            case 1: memset(number, 0, 32); number[0] = dice() % 3; break;
            case 2: mpn_sub_1(number, modulus, 4, 1 + dice() % 3); break;
            case 3: number[dice() % 3] = ~0ull; break;
        }
    } while (mpn_cmp(number, modulus, 4) >= 0);
}

static long compare(const uint64_t *modulus, const Pair (&pairs)[3])
{
    long different = 0;
    for (int round = 0; round < 1000000; round++) {
        uint64_t a[4], b[4], x[4], y[4];
        pick(a, modulus);
        pick(b, modulus);
        for (const Pair &pair : pairs) {
            pair.before(x, a, b);
            pair.after(y, a, b);
            different += memcmp(x, y, 32) != 0;
            // The result can go where one of the numbers was, or both.
            memcpy(y, a, 32);
            pair.after(y, y, b);
            different += memcmp(x, y, 32) != 0;
            pair.before(x, a, a);
            memcpy(y, a, 32);
            pair.after(y, y, y);
            different += memcmp(x, y, 32) != 0;
        }
    }
    return different;
}

int main()
{
    const long different = compare(before::q::Fq_rawq, {{before::q::Fq_rawAdd, after::q::Fq_rawAdd}, {before::q::Fq_rawSub, after::q::Fq_rawSub}, {before::q::Fq_rawMMul, after::q::Fq_rawMMul}})
        + compare(before::r::Fr_rawq, {{before::r::Fr_rawAdd, after::r::Fr_rawAdd}, {before::r::Fr_rawSub, after::r::Fr_rawSub}, {before::r::Fr_rawMMul, after::r::Fr_rawMMul}});
    printf("%ld results are different\n", different);
    return different != 0;
}

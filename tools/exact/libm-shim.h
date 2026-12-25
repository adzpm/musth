/* Single precision libm functions as correctly rounded results of the
   double ones, so the reference is the same on every platform (and matches
   web/exact/plutovg.js); the console's own libm may differ in the last bit
   on rare inputs. Included before plutovg's sources by make-vectors.sh. */
#include <math.h>
#define sinf(x) ((float) sin((double) (x)))
#define cosf(x) ((float) cos((double) (x)))
#define tanf(x) ((float) tan((double) (x)))
#define atan2f(y, x) ((float) atan2((double) (y), (double) (x)))
#define sqrtf(x) ((float) sqrt((double) (x)))
#define powf(x, y) ((float) pow((double) (x), (double) (y)))

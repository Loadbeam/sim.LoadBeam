---

name: add-vendor-profile
description: Add a load balancer or global router to the simulator, or correct an existing vendor default or behaviour. Use for any change to src/vendors.
---

# Add or correct a vendor profile

1. Check `SPEC.md` section 2. If the product is out of scope, stop and ask.
2. Open the vendor's official documentation for each default and behaviour.
   Record the URL and today's date. Do not fill gaps from memory.
3. List what you could not confirm. Those become `approximated`, with the
   assumption stated.
4. Write a failing acceptance test for each behaviour, with the expected number
   worked out by hand in a comment.
5. Add the profile, following an existing file in `packages/engine/src/vendors`.
6. Check each setting has an effect in every topology that offers it. Hide it
   where it does not.
7. Run `pnpm verify`, then report what is documented, what is approximated and
   what changed for existing scenarios.

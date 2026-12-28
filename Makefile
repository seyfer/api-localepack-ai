# Admin order actions
# Local (uses .env):
#   make admin-retry <order-uuid>
#   make admin-retry-lang <lang-code> <order-uuid>
#   make admin-reprocess <order-uuid>
#   make admin-reset <order-uuid>          (any state)
#   make admin-cancel <order-uuid>         (any state, no re-queue)
#   make admin-confirm-payment <order-uuid>
#   make admin-refund <order-uuid>
# Prod (uses .env.prod.api):
#   make prod-admin-retry <order-uuid>
#   make prod-admin-retry-lang <lang-code> <order-uuid>
#   make prod-admin-reprocess <order-uuid>
#   make prod-admin-reset <order-uuid>     (any state)
#   make prod-admin-cancel <order-uuid>    (any state, no re-queue)
#   make prod-admin-confirm-payment <order-uuid>
#   make prod-admin-refund <order-uuid>

TARGETS := admin-retry admin-retry-lang admin-reprocess admin-reset admin-cancel admin-confirm-payment admin-refund \
           prod-admin-retry prod-admin-retry-lang prod-admin-reprocess prod-admin-reset prod-admin-cancel prod-admin-confirm-payment prod-admin-refund
ARGS := $(filter-out $(TARGETS),$(MAKECMDGOALS))
ORDER_UUID := $(word 1,$(ARGS))
LANG_CODE := $(word 1,$(ARGS))
ORDER_UUID_LANG := $(word 2,$(ARGS))

# Local targets
stripe-listen:
	stripe listen --forward-to localhost:3000/api/v1/stripe/webhook

admin-retry:
	@test -n "$(ORDER_UUID)" || (echo "Usage: make admin-retry <order-uuid>" && exit 1)
	npm run admin:retry -- $(ORDER_UUID)

admin-retry-lang:
	@test -n "$(LANG_CODE)" || (echo "Usage: make admin-retry-lang <lang-code> <order-uuid>" && exit 1)
	@test -n "$(ORDER_UUID_LANG)" || (echo "Usage: make admin-retry-lang <lang-code> <order-uuid>" && exit 1)
	npm run admin:retry-lang -- $(LANG_CODE) $(ORDER_UUID_LANG)

admin-reprocess:
	@test -n "$(ORDER_UUID)" || (echo "Usage: make admin-reprocess <order-uuid>" && exit 1)
	npm run admin:reprocess -- $(ORDER_UUID)

admin-reset:
	@test -n "$(ORDER_UUID)" || (echo "Usage: make admin-reset <order-uuid>" && exit 1)
	npm run admin:reset -- $(ORDER_UUID)

admin-cancel:
	@test -n "$(ORDER_UUID)" || (echo "Usage: make admin-cancel <order-uuid>" && exit 1)
	npm run admin:cancel -- $(ORDER_UUID)

admin-confirm-payment:
	@test -n "$(ORDER_UUID)" || (echo "Usage: make admin-confirm-payment <order-uuid>" && exit 1)
	npm run admin:confirm-payment -- $(ORDER_UUID)

admin-refund:
	@test -n "$(ORDER_UUID)" || (echo "Usage: make admin-refund <order-uuid>" && exit 1)
	npm run admin:refund -- $(ORDER_UUID)

# Prod targets
prod-admin-retry:
	@test -n "$(ORDER_UUID)" || (echo "Usage: make prod-admin-retry <order-uuid>" && exit 1)
	ENV_FILE=.env.prod.api npm run admin:retry -- $(ORDER_UUID)

prod-admin-retry-lang:
	@test -n "$(LANG_CODE)" || (echo "Usage: make prod-admin-retry-lang <lang-code> <order-uuid>" && exit 1)
	@test -n "$(ORDER_UUID_LANG)" || (echo "Usage: make prod-admin-retry-lang <lang-code> <order-uuid>" && exit 1)
	ENV_FILE=.env.prod.api npm run admin:retry-lang -- $(LANG_CODE) $(ORDER_UUID_LANG)

prod-admin-reprocess:
	@test -n "$(ORDER_UUID)" || (echo "Usage: make prod-admin-reprocess <order-uuid>" && exit 1)
	ENV_FILE=.env.prod.api npm run admin:reprocess -- $(ORDER_UUID)

prod-admin-reset:
	@test -n "$(ORDER_UUID)" || (echo "Usage: make prod-admin-reset <order-uuid>" && exit 1)
	ENV_FILE=.env.prod.api npm run admin:reset -- $(ORDER_UUID)

prod-admin-cancel:
	@test -n "$(ORDER_UUID)" || (echo "Usage: make prod-admin-cancel <order-uuid>" && exit 1)
	ENV_FILE=.env.prod.api npm run admin:cancel -- $(ORDER_UUID)

prod-admin-confirm-payment:
	@test -n "$(ORDER_UUID)" || (echo "Usage: make prod-admin-confirm-payment <order-uuid>" && exit 1)
	ENV_FILE=.env.prod.api npm run admin:confirm-payment -- $(ORDER_UUID)

prod-admin-refund:
	@test -n "$(ORDER_UUID)" || (echo "Usage: make prod-admin-refund <order-uuid>" && exit 1)
	ENV_FILE=.env.prod.api npm run admin:refund -- $(ORDER_UUID)

# Catch-all so "make admin-retry <uuid>" doesn't treat <uuid> as a target
%:
	@:

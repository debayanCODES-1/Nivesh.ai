.PHONY: test demo bench server web

test:
	python -m pytest -q

demo:
	python -m bench.replay

bench:
	python -m bench.replay --repetitions 100 --baseline bench/baseline.json

server:
	uvicorn apps.server.main:app --reload --host 0.0.0.0 --port 8000

web:
	cd apps/web && npm run dev

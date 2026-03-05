# API Keys Reference

## Master API Key
```
sg_master_268b489041ca9228
```

## Test API Key (created)
```
sg_uBdZxoo2udK0Fg2R9M2BsbzBOYfjCBkH
```

## Usage
```bash
# Admin operations (master key)
curl -H "x-api-key: sg_master_268b489041ca9228" \
  https://storage-gateway.masipah1973.workers.dev/accounts

# App operations (test key)  
curl -H "x-api-key: sg_uBdZxoo2udK0Fg2R9M2BsbzBOYfjCBkH" \
  https://storage-gateway.masipah1973.workers.dev/stats
```

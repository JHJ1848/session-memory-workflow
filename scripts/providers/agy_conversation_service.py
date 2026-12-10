#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Antigravity (AGY) ConversationService Connect HTTP+JSON Client (Python)
Zero external dependencies — built purely on Python standard library (urllib, json, os).

Official RPC methods:
  - CreateConversation
  - ListConversations
  - GetConversation
  - UpdateConversation
  - DeleteConversation
"""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

SERVICE_PATH = "/product.v1.ConversationService"
DEFAULT_TIMEOUT_MS = 5000


def normalize_ls_address(raw_address):
    """Normalize ANTIGRAVITY_LS_ADDRESS (supports host:port or http(s)://host:port)."""
    trimmed = "" if raw_address is None else str(raw_address).strip()
    if not trimmed:
        return {"valid": False, "base_url": None, "reason": "ANTIGRAVITY_LS_ADDRESS is not set"}
    with_scheme = trimmed if trimmed.lower().startswith(("http://", "https://")) else f"http://{trimmed}"
    try:
        parsed = urllib.parse.urlparse(with_scheme)
        if not parsed.netloc:
            return {"valid": False, "base_url": None, "reason": f"Invalid ANTIGRAVITY_LS_ADDRESS: {trimmed}"}
        base_path = parsed.path.rstrip("/")
        base_url = f"{parsed.scheme}://{parsed.netloc}{base_path}"
        return {"valid": True, "base_url": base_url, "reason": None}
    except Exception as err:
        return {"valid": False, "base_url": None, "reason": f"Invalid ANTIGRAVITY_LS_ADDRESS: {err}"}


def get_service_config(options=None):
    """Resolve ConversationService configuration from environment variables and optional overrides."""
    opts = options if isinstance(options, dict) else {}
    env = opts.get("env") if opts.get("env") is not None else os.environ

    raw_address = opts.get("ls_address") or opts.get("lsAddress") or env.get("ANTIGRAVITY_LS_ADDRESS", "")
    raw_token = opts.get("csrf_token") or opts.get("csrfToken") or env.get("ANTIGRAVITY_CSRF_TOKEN", "")
    project_id = str(opts.get("project_id") or opts.get("projectId") or env.get("ANTIGRAVITY_PROJECT_ID", "")).strip() or None
    conversation_id = str(
        opts.get("conversation_id") or opts.get("conversationId") or env.get("ANTIGRAVITY_CONVERSATION_ID", "")
    ).strip() or None

    raw_timeout = opts.get("timeout_ms") or opts.get("timeoutMs") or DEFAULT_TIMEOUT_MS
    try:
        timeout_ms = int(raw_timeout) if int(raw_timeout) > 0 else DEFAULT_TIMEOUT_MS
    except Exception:
        timeout_ms = DEFAULT_TIMEOUT_MS

    addr_info = normalize_ls_address(raw_address)
    csrf_token = str(raw_token or "").strip()
    missing = []
    if not str(raw_address or "").strip():
        missing.append("ANTIGRAVITY_LS_ADDRESS")
    if not csrf_token:
        missing.append("ANTIGRAVITY_CSRF_TOKEN")

    if not addr_info["valid"]:
        return {
            "available": False,
            "address": str(raw_address or "").strip() or None,
            "base_url": None,
            "csrf_token": csrf_token or None,
            "project_id": project_id,
            "conversation_id": conversation_id,
            "timeout_ms": timeout_ms,
            "missing": missing,
            "reason": addr_info["reason"],
        }

    if not csrf_token:
        return {
            "available": False,
            "address": str(raw_address).strip(),
            "base_url": addr_info["base_url"],
            "csrf_token": None,
            "project_id": project_id,
            "conversation_id": conversation_id,
            "timeout_ms": timeout_ms,
            "missing": missing,
            "reason": "ANTIGRAVITY_CSRF_TOKEN is not set",
        }

    return {
        "available": True,
        "address": str(raw_address).strip(),
        "base_url": addr_info["base_url"],
        "csrf_token": csrf_token,
        "project_id": project_id,
        "conversation_id": conversation_id,
        "timeout_ms": timeout_ms,
        "missing": [],
        "reason": None,
    }


def is_available(options=None):
    """Quick availability check without performing network I/O."""
    return bool(get_service_config(options).get("available"))


def _unavailable_result(method, reason, **extra):
    res = {
        "available": False,
        "ok": False,
        "method": method,
        "status": None,
        "code": "UNAVAILABLE",
        "reason": reason or "ConversationService is unavailable",
    }
    res.update(extra)
    return res


def _parse_tags(tags):
    if isinstance(tags, (list, tuple)):
        return [str(t).strip() for t in tags if str(t).strip()]
    if isinstance(tags, str):
        return [t.strip() for t in tags.split(",") if t.strip()]
    return None


def _unwrap_conversation(data):
    if not isinstance(data, dict):
        return None
    if isinstance(data.get("conversation"), dict):
        return data["conversation"]
    if data.get("id"):
        return data
    return data


def _normalize_transport_response(method, status, raw_body):
    if raw_body is not None and not isinstance(raw_body, str):
        parsed = raw_body
    else:
        text = str(raw_body or "").strip()
        if not text:
            parsed = {}
        else:
            try:
                parsed = json.loads(text)
            except json.JSONDecodeError:
                if status == 403 and "not allowed for HTTP" in text:
                    return _unavailable_result(method, text, status=status)
                return {
                    "available": 200 <= status < 500 and status != 403,
                    "ok": False,
                    "method": method,
                    "status": status,
                    "code": "INVALID_JSON",
                    "reason": f"Non-JSON response (HTTP {status}): {text[:200]}",
                    "raw": text,
                }

    if 200 <= status < 300:
        return {
            "available": True,
            "ok": True,
            "method": method,
            "status": status,
            "data": parsed,
        }

    err_msg = None
    if isinstance(parsed, dict):
        err_msg = parsed.get("message") or parsed.get("error") or parsed.get("reason")
    err_msg = err_msg or f"HTTP {status}"
    is_sandbox_block = status == 403 and "not allowed for HTTP" in str(err_msg)
    return {
        "available": not is_sandbox_block,
        "ok": False,
        "method": method,
        "status": status,
        "code": (parsed.get("code") if isinstance(parsed, dict) else None) or f"HTTP_{status}",
        "reason": err_msg,
        "data": parsed,
    }


def call_method(method, payload=None, options=None):
    """Execute a Connect HTTP+JSON POST call against ConversationService/<method>."""
    opts = options if isinstance(options, dict) else {}
    config = get_service_config(opts)
    if not config["available"]:
        return _unavailable_result(method, config["reason"], missing=config["missing"])

    endpoint = f"{config['base_url']}{SERVICE_PATH}/{method}"
    body_bytes = json.dumps(payload or {}, ensure_ascii=False).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        "x-antigravity-csrf-token": config["csrf_token"],
    }

    mock_request = opts.get("mock_request") or opts.get("mockRequest")
    if callable(mock_request):
        try:
            mocked = mock_request({"method": method, "endpoint": endpoint, "headers": headers, "payload": payload or {}, "config": config})
            if not isinstance(mocked, dict):
                return _unavailable_result(method, "Empty response from mock_request")
            return _normalize_transport_response(method, int(mocked.get("status", 200)), mocked.get("body"))
        except Exception as err:
            return _unavailable_result(method, str(err))

    try:
        req = urllib.request.Request(endpoint, data=body_bytes, headers=headers, method="POST")
        # Local Language Server must bypass system HTTP proxy settings.
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        timeout_sec = max(0.1, config["timeout_ms"] / 1000.0)
        with opener.open(req, timeout=timeout_sec) as resp:
            status = getattr(resp, "status", None) or resp.getcode() or 200
            raw_text = resp.read().decode("utf-8", errors="replace")
            return _normalize_transport_response(method, int(status), raw_text)
    except urllib.error.HTTPError as err:
        raw_text = ""
        try:
            raw_text = err.read().decode("utf-8", errors="replace")
        except Exception:
            pass
        return _normalize_transport_response(method, int(err.code), raw_text or str(err.reason))
    except urllib.error.URLError as err:
        return _unavailable_result(method, f"Connection failed: {err.reason}", code="NETWORK_ERROR")
    except Exception as err:
        return _unavailable_result(method, f"Request failed: {err}")


def create_conversation(params=None, options=None, **kwargs):
    """1. CreateConversation"""
    p = dict(params) if isinstance(params, dict) else {}
    p.update(kwargs)
    config = get_service_config(options)
    body = {}

    has_explicit_project = "projectId" in p or "project_id" in p
    raw_project_id = p.get("projectId", p.get("project_id")) if has_explicit_project else config.get("project_id")
    if raw_project_id is not None and str(raw_project_id).strip() != "":
        body["projectId"] = str(raw_project_id).strip()

    env_id = p.get("environmentId") if "environmentId" in p else p.get("environment_id")
    if env_id is not None and str(env_id).strip() != "":
        body["environmentId"] = str(env_id).strip()

    if p.get("title") is not None and str(p["title"]) != "":
        body["title"] = str(p["title"])

    tags = _parse_tags(p.get("tags"))
    if tags:
        body["tags"] = tags

    if p.get("model") is not None and str(p["model"]).strip() != "":
        body["model"] = str(p["model"]).strip()

    prompt = p.get("prompt")
    if prompt is not None:
        if isinstance(prompt, str):
            if prompt != "":
                body["prompt"] = [{"text": prompt}]
        elif isinstance(prompt, list) and len(prompt) > 0:
            body["prompt"] = prompt

    res = call_method("CreateConversation", body, options)
    if not res.get("ok"):
        return res
    conversation = _unwrap_conversation(res.get("data"))
    return {
        **res,
        "conversation": conversation,
        "conversation_id": conversation.get("id") if isinstance(conversation, dict) else None,
    }


def list_conversations(params=None, options=None, **kwargs):
    """2. ListConversations"""
    p = dict(params) if isinstance(params, dict) else {}
    p.update(kwargs)
    body = {}

    page_size = p.get("pageSize") if "pageSize" in p else p.get("page_size")
    if page_size is not None and int(page_size) > 0:
        body["pageSize"] = int(page_size)

    page_token = p.get("pageToken") if "pageToken" in p else p.get("page_token")
    if page_token is not None and str(page_token) != "":
        body["pageToken"] = str(page_token)

    project_id = p.get("projectId") if "projectId" in p else p.get("project_id")
    if project_id is not None and str(project_id).strip() != "":
        body["projectId"] = str(project_id).strip()

    parent_id = p.get("parentConversationId") if "parentConversationId" in p else p.get("parent_conversation_id")
    if parent_id is not None:
        body["parentConversationId"] = str(parent_id)

    tags = _parse_tags(p.get("tags"))
    if tags:
        body["tags"] = tags

    include_archived = p.get("includeArchived") if "includeArchived" in p else p.get("include_archived")
    if isinstance(include_archived, bool):
        body["includeArchived"] = include_archived

    res = call_method("ListConversations", body, options)
    if not res.get("ok"):
        return res
    data = res.get("data") or {}
    conversations = data.get("conversations") if isinstance(data.get("conversations"), list) else []
    return {
        **res,
        "conversations": conversations,
        "nextPageToken": data.get("nextPageToken") or "",
    }


def _resolve_conversation_id(input_val, config):
    if isinstance(input_val, str):
        return input_val.strip() or config.get("conversation_id")
    if isinstance(input_val, dict):
        cid = input_val.get("conversationId") or input_val.get("conversation_id") or input_val.get("id")
        if cid is not None and str(cid).strip():
            return str(cid).strip()
    return config.get("conversation_id")


def get_conversation(conversation_id_or_params=None, options=None):
    """3. GetConversation"""
    config = get_service_config(options)
    conversation_id = _resolve_conversation_id(conversation_id_or_params, config)
    if not conversation_id:
        return {
            "available": config["available"],
            "ok": False,
            "method": "GetConversation",
            "code": "INVALID_ARGUMENT",
            "reason": "conversationId is required",
        }
    res = call_method("GetConversation", {"conversationId": conversation_id}, options)
    if not res.get("ok"):
        return res
    conversation = _unwrap_conversation(res.get("data"))
    return {
        **res,
        "conversation": conversation,
        "conversation_id": conversation.get("id") if isinstance(conversation, dict) else None,
    }


def _normalize_annotations(input_obj):
    src = input_obj.get("annotations") if isinstance(input_obj.get("annotations"), dict) else input_obj
    annotations = {}
    if src.get("title") is not None:
        annotations["title"] = str(src["title"])
    if isinstance(src.get("archived"), bool):
        annotations["archived"] = src["archived"]
    if isinstance(src.get("pinned"), bool):
        annotations["pinned"] = src["pinned"]
    if isinstance(src.get("starred"), bool):
        annotations["starred"] = src["starred"]
    if src.get("tags") is not None:
        parsed_tags = _parse_tags(src["tags"])
        if parsed_tags is not None:
            annotations["tags"] = parsed_tags
    has_group = "conversationGroupId" in src or "conversation_group_id" in src
    if has_group:
        group_id = src.get("conversationGroupId") if "conversationGroupId" in src else src.get("conversation_group_id")
        if group_id is not None:
            annotations["conversationGroupId"] = str(group_id)
    return annotations


def update_conversation(conversation_id_or_params, annotations_or_options=None, maybe_options=None):
    """4. UpdateConversation"""
    if isinstance(conversation_id_or_params, str):
        conversation_id = conversation_id_or_params.strip()
        annotations = _normalize_annotations(annotations_or_options or {})
        options = maybe_options
    elif isinstance(conversation_id_or_params, dict):
        params = conversation_id_or_params
        conversation_id = str(
            params.get("conversationId") or params.get("conversation_id") or params.get("id") or ""
        ).strip()
        annotations = _normalize_annotations(params)
        options = annotations_or_options
    else:
        conversation_id = ""
        annotations = {}
        options = annotations_or_options

    config = get_service_config(options)
    if not conversation_id:
        conversation_id = config.get("conversation_id") or ""
    if not conversation_id:
        return {
            "available": config["available"],
            "ok": False,
            "method": "UpdateConversation",
            "code": "INVALID_ARGUMENT",
            "reason": "conversationId is required",
        }
    if not annotations:
        return {
            "available": config["available"],
            "ok": False,
            "method": "UpdateConversation",
            "code": "INVALID_ARGUMENT",
            "reason": "At least one annotation field (title, archived, pinned, starred, tags, conversationGroupId) is required",
        }

    res = call_method("UpdateConversation", {"conversationId": conversation_id, "annotations": annotations}, options)
    if not res.get("ok"):
        return res
    conversation = _unwrap_conversation(res.get("data"))
    return {
        **res,
        "conversation": conversation,
        "conversation_id": conversation.get("id") if isinstance(conversation, dict) else None,
    }


def delete_conversation(conversation_id_or_params, options=None):
    """5. DeleteConversation"""
    config = get_service_config(options)
    if isinstance(conversation_id_or_params, str):
        conversation_id = conversation_id_or_params.strip()
    elif isinstance(conversation_id_or_params, dict):
        conversation_id = str(
            conversation_id_or_params.get("conversationId")
            or conversation_id_or_params.get("conversation_id")
            or conversation_id_or_params.get("id")
            or ""
        ).strip()
    else:
        conversation_id = ""

    if not conversation_id:
        return {
            "available": config["available"],
            "ok": False,
            "method": "DeleteConversation",
            "code": "INVALID_ARGUMENT",
            "reason": "conversationId is required for delete_conversation",
        }
    res = call_method("DeleteConversation", {"conversationId": conversation_id}, options)
    if not res.get("ok"):
        return res
    return {**res, "deleted": True, "conversation_id": conversation_id}


# CamelCase aliases for JS/Python API parity
createConversation = create_conversation
listConversations = list_conversations
getConversation = get_conversation
updateConversation = update_conversation
deleteConversation = delete_conversation


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8")
        except Exception:
            pass
    print(json.dumps(get_service_config(), ensure_ascii=False, indent=2))
